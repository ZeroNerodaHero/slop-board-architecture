use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use axum::extract::ws::{CloseFrame, Message, Utf8Bytes, WebSocket, WebSocketUpgrade};
use axum::extract::State;
use axum::http::HeaderMap;
use axum::response::IntoResponse;
use axum::routing::get;
use axum::{Json, Router};
use crate::timings::Redis;
use redis::streams::{StreamId, StreamRangeReply, StreamReadOptions, StreamReadReply};
use redis::AsyncCommands;
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use sqlx::PgPool;
use tokio::sync::{mpsc, watch, Mutex, Notify};
use uuid::Uuid;

use crate::auth::{session_hash, whoami, Account};
use crate::chat_access::{may_end_access, Access, CHECK_EVERY};
use crate::dm_calls;
use crate::open_logins::OpenLogins;
use crate::presence::{self, Presence, Status, EVENTS_KEEP, EVENTS_KEY, LOGINS_ENDED, SEEN_TTL_SECS, SEEN_WINDOW_MS};
use crate::socket::{close_for_login, first_text, frame_of, locked, ping, send, send_frame, Beat, Heartbeat, IpSlots, DRAIN_LIMIT, MAX_FRAME_BYTES, READ_BLOCK_MS, SEND_TIMEOUT};
use crate::valid_name;

const REPLAY_MS: i64 = 10_000;
const RECHECK_EVERY: Duration = Duration::from_secs(30);
const REGATE_EVERY: Duration = Duration::from_secs(2);
const MAX_SOCKETS_PER_IP: usize = 20;
pub(crate) const OUT_QUEUE: usize = 1024;
const MAX_WATCHES: usize = 1000;
const MAX_WATCH_FRAMES_PER_MIN: u32 = 2000;
const GROUP_TOPIC: &str = "group:";
const TOLD_LOOK: usize = 2 * EVENTS_KEEP;

fn group_topic(watch: &str) -> Option<&str> {
    watch.strip_prefix(GROUP_TOPIC).filter(|name| valid_name(name))
}

fn is_topic(watch: &str) -> bool {
    watch.starts_with(GROUP_TOPIC) || watch.starts_with("board:")
}

fn board_topic(watch: &str) -> bool {
    watch.strip_prefix("board:").is_some_and(crate::rt::board_topic)
}

type SocketId = u64;

struct GroupGate {
    public: bool,
    adult: bool,
    members: Vec<Uuid>,
}

fn may_watch(gate: Option<&GroupGate>, account: Option<Uuid>, admins: &[Uuid]) -> bool {
    let Some(g) = gate else { return false };
    match account {
        Some(id) => crate::moderate::sees_group(g.public, g.adult, g.members.contains(&id), admins.contains(&id)),
        None => crate::moderate::roster_public(g.public, g.adult),
    }
}

#[derive(Default)]
struct Audience {
    only: Option<HashSet<Uuid>>,
    except: HashSet<Uuid>,
}

impl Audience {
    fn of(only: Option<String>, except: Option<String>) -> Self {
        let ids = |field: String| serde_json::from_str(&field).unwrap_or_default();
        Self { only: only.map(ids), except: except.map(ids).unwrap_or_default() }
    }

    fn has(&self, account: Option<Uuid>) -> bool {
        self.only.as_ref().is_none_or(|only| account.is_some_and(|id| only.contains(&id))) && !account.is_some_and(|id| self.except.contains(&id))
    }
}

fn nothing_missed(news: &[StreamId], group: &str, since: &str, name: Option<&str>, account: Option<Uuid>) -> bool {
    let Some((read, after)) = news.split_first() else { return false };
    read.id == since && news.len() < TOLD_LOOK && !after.iter().any(|entry| concerns(entry, group, name, account))
}

fn renamed_to(news: &[StreamId]) -> Vec<String> {
    news.iter().filter(|entry| entry.get::<String>("type").as_deref() == Some("renamed")).filter_map(|entry| entry.get("to")).collect()
}

async fn shown_in(db: &PgPool, group: &str, names: &[String]) -> Result<bool, sqlx::Error> {
    if names.is_empty() {
        return Ok(false);
    }
    sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM users u WHERE u.name = ANY($2)
           AND (EXISTS (SELECT 1 FROM memberships m WHERE m.group_name = $1 AND m.user_id = u.id)
             OR EXISTS (SELECT 1 FROM channels c WHERE c.server = $1 AND c.created_by_id = u.id)))",
    )
    .bind(group)
    .bind(names)
    .fetch_one(db)
    .await
}

fn concerns(entry: &StreamId, group: &str, name: Option<&str>, account: Option<Uuid>) -> bool {
    let about = entry.get::<String>("name").as_deref() == Some(group);
    match entry.get::<String>("type").as_deref() {
        Some("group") => about && Audience::of(entry.get("only"), entry.get("except")).has(account),
        Some("group_tell") => {
            let to: Vec<String> = entry.get::<String>("to").and_then(|to| serde_json::from_str(&to).ok()).unwrap_or_default();
            about && name.is_some_and(|name| to.iter().any(|one| one == name))
        }
        _ => false,
    }
}

fn parse_ids(raw: &str) -> Vec<i64> {
    raw.split(',').filter_map(|id| id.parse().ok()).collect()
}

fn regate_around(what: &str, data: &Map<String, Value>) -> (bool, bool) {
    match what {
        "access" if data.get("public") == Some(&Value::Bool(false)) => (false, true),
        "access" | "adult" | "joined" | "shield" => (true, false),
        "left" | "banned" | "deleted" => (false, true),
        _ => (false, false),
    }
}

const FIRST_IN: &str = r#"
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', '(' .. (tonumber(ARGV[2]) - tonumber(ARGV[4])))
local was = redis.call('ZCARD', KEYS[1])
redis.call('ZADD', KEYS[1], ARGV[2], ARGV[1])
redis.call('EXPIRE', KEYS[1], ARGV[5])
if was == 0 then
  redis.call('XADD', KEYS[2], 'MAXLEN', '~', ARGV[6], '*', 'type', 'seen', 'name', ARGV[3], 'here', '1')
  return 1
end
return 0
"#;

const LAST_OUT: &str = r#"
redis.call('ZREM', KEYS[1], ARGV[1])
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', '(' .. (tonumber(ARGV[2]) - tonumber(ARGV[4])))
if redis.call('ZCARD', KEYS[1]) == 0 then
  redis.call('DEL', KEYS[1])
  redis.call('XADD', KEYS[2], 'MAXLEN', '~', ARGV[6], '*', 'type', 'seen', 'name', ARGV[3], 'here', '0')
  return 0
end
return 1
"#;

#[derive(Clone)]
pub(crate) struct Gateway {
    db: PgPool,
    redis: Redis,
    client: redis::Client,
    shutdown: watch::Receiver<bool>,
    host: Arc<str>,
    next: Arc<AtomicU64>,
    registry: Registry,
    refresh: Arc<Notify>,
    per_ip: IpSlots,
    admins: Arc<[Uuid]>,
    gate: Arc<Mutex<()>>,
    ungated: Arc<std::sync::Mutex<HashSet<String>>>,
    leaves: mpsc::UnboundedSender<Left>,
    access: Access,
    logins: OpenLogins,
}

type Left = (String, String);

#[derive(Clone, Default)]
pub(crate) struct Registry(Arc<std::sync::Mutex<Sockets>>);

pub(crate) struct Seat {
    registry: Registry,
    leaves: mpsc::UnboundedSender<Left>,
    id: SocketId,
    sid: String,
    going: bool,
}

impl Seat {
    pub(crate) fn restarting(&mut self) {
        self.going = true;
    }
}

impl Drop for Seat {
    fn drop(&mut self) {
        let name = self.registry.remove(self.id);
        if let (Some(name), false) = (name, self.going) {
            let _ = self.leaves.send((std::mem::take(&mut self.sid), name));
        }
    }
}

#[derive(Default)]
struct Sockets {
    by_id: HashMap<SocketId, Entry>,
    own: HashMap<String, HashSet<SocketId>>,
    watchers: HashMap<String, HashSet<SocketId>>,
}

struct Entry {
    tx: mpsc::Sender<Frame>,
    kick: Arc<Notify>,
    name: Option<String>,
    account: Option<Uuid>,
    watching: HashSet<String>,
    told: HashMap<String, Presence>,
    me: Option<(Presence, Status)>,
}

pub(crate) type Frame = Utf8Bytes;

impl Entry {
    fn put(&self, out: Out) {
        self.put_frame(frame_of(&out));
    }

    fn put_frame(&self, f: Frame) {
        if let Err(mpsc::error::TrySendError::Full(_)) = self.tx.try_send(f) {
            self.kick.notify_one();
        }
    }
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "lowercase")]
enum In {
    Hello,
    Watch { name: String },
    Unwatch { name: String },
}

#[derive(Serialize, Clone)]
#[serde(tag = "type", rename_all = "lowercase")]
enum Out {
    Me { name: Option<String>, presence: Presence, status: Status },
    Presence { name: String, presence: Presence },
    Renamed { name: String, to: String },
    Dm {
        id: i64,
        from: String,
        to: String,
        text: String,
        at: i64,
        #[serde(skip_serializing_if = "Option::is_none")]
        from_id: Option<String>,
        #[serde(skip_serializing_if = "Vec::is_empty")]
        images: Vec<String>,
        #[serde(skip_serializing_if = "crate::chat_images::Sizes::is_empty")]
        sizes: crate::chat_images::Sizes,
        #[serde(skip_serializing_if = "Option::is_none")]
        video: Option<crate::chat::Video>,
        #[serde(skip_serializing_if = "Option::is_none")]
        audio: Option<crate::chat::Audio>,
        #[serde(skip_serializing_if = "Option::is_none")]
        reply: Option<Value>,
        #[serde(skip_serializing_if = "Vec::is_empty")]
        mentions: Vec<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        call: Option<Value>,
        #[serde(skip_serializing_if = "Option::is_none")]
        kind: Option<&'static str>,
        #[serde(skip_serializing_if = "Option::is_none")]
        mascot: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        sealed: Option<Value>,
        #[serde(skip_serializing_if = "Option::is_none")]
        notice: Option<String>,
    },
    #[serde(rename = "shield_keys")]
    ShieldKeys { name: String, user_id: String, kid: Option<String> },
    #[serde(rename = "shield_unlock")]
    ShieldUnlock { what: String },
    #[serde(rename = "shield_link")]
    ShieldLink {
        link_id: String,
        state: String,
        epk: Option<String>,
        peer: Option<Value>,
        #[serde(skip_serializing_if = "Option::is_none")]
        via: Option<u8>,
        #[serde(skip_serializing_if = "Option::is_none")]
        reason: Option<String>,
    },
    #[serde(rename = "dm_shield_req")]
    DmShieldReq { from: String, to: String, by: Option<String>, at: Option<i64>, state: String },
    #[serde(rename = "dm_react")]
    DmReact { id: i64, from: String, to: String, emoji: String, on: bool },
    #[serde(rename = "dm_delete")]
    DmDelete { id: i64, from: String, to: String },
    #[serde(rename = "dm_delete_many")]
    DmDeleteMany { ids: Vec<i64>, from: String, to: String },
    #[serde(rename = "dm_embed")]
    DmEmbed { id: i64, from: String, to: String, embed: Option<crate::unfurl::Embed> },
    #[serde(rename = "dm_read")]
    DmRead {
        name: String,
        peer: String,
        id: i64,
        #[serde(skip_serializing_if = "Option::is_none")]
        peer_id: Option<String>,
    },
    Notification {
        to: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        to_id: Option<Uuid>,
        id: i64,
        kind: String,
        name: String,
        verified: bool,
        avatar: Option<i64>,
        at: i64,
        text: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        actor: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        channel: Option<String>,
        #[serde(skip_serializing_if = "std::ops::Not::not")]
        sealed: bool,
    },
    #[serde(rename = "notify_read")]
    NotifyRead { name: String, id: i64 },
    #[serde(rename = "notify_removed")]
    NotifyRemoved { name: String, id: i64 },
    #[serde(rename = "notify_back")]
    NotifyBack {
        name: String,
        id: i64,
        #[serde(skip_serializing_if = "Option::is_none")]
        row: Option<Value>,
    },
    #[serde(rename = "follows_changed")]
    FollowsChanged {
        to: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        to_id: Option<Uuid>,
        #[serde(skip_serializing_if = "Option::is_none")]
        by: Option<u64>,
    },
    #[serde(rename = "asks_changed")]
    AsksChanged {
        to: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        to_id: Option<Uuid>,
    },
    #[serde(rename = "chat_read")]
    ChatRead {
        name: String,
        channel: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        id: Option<i64>,
    },
    Group {
        group: String,
        what: String,
        #[serde(flatten)]
        data: serde_json::Map<String, Value>,
    },
    Call {
        caller: String,
        callee: String,
        what: String,
        #[serde(flatten)]
        data: serde_json::Map<String, Value>,
    },
    Error { error: &'static str },
    #[serde(rename = "board_feed")]
    BoardFeed {
        #[serde(flatten)]
        data: serde_json::Map<String, Value>,
    },
    #[serde(rename = "board_post")]
    BoardPost {
        #[serde(flatten)]
        data: serde_json::Map<String, Value>,
    },
    #[serde(rename = "board_post_removed")]
    BoardPostRemoved {
        #[serde(flatten)]
        data: serde_json::Map<String, Value>,
    },
    #[serde(rename = "board_post_card")]
    BoardPostCard {
        #[serde(flatten)]
        data: serde_json::Map<String, Value>,
    },
    #[serde(rename = "board_picture_removed")]
    BoardPictureRemoved {
        #[serde(flatten)]
        data: serde_json::Map<String, Value>,
    },
    #[serde(rename = "board_thread_state")]
    BoardThreadState {
        #[serde(flatten)]
        data: serde_json::Map<String, Value>,
    },
    #[serde(rename = "board_counts")]
    BoardCounts {
        #[serde(flatten)]
        data: serde_json::Map<String, Value>,
    },
    #[serde(rename = "board_list")]
    BoardList {
        #[serde(flatten)]
        data: serde_json::Map<String, Value>,
    },
}

impl Registry {
    fn lock(&self) -> std::sync::MutexGuard<'_, Sockets> {
        locked(&self.0)
    }

    pub(crate) fn is_empty(&self) -> bool {
        self.lock().by_id.is_empty()
    }

    fn insert(&self, id: SocketId, tx: mpsc::Sender<Frame>, kick: Arc<Notify>, name: Option<String>, account: Option<Uuid>) {
        let mut s = self.lock();
        if let Some(n) = &name {
            s.own.entry(n.clone()).or_default().insert(id);
        }
        s.by_id.insert(id, Entry { tx, kick, name, account, watching: HashSet::new(), told: HashMap::new(), me: None });
    }

    fn remove(&self, id: SocketId) -> Option<String> {
        let mut s = self.lock();
        let e = s.by_id.remove(&id)?;
        if let Some(n) = &e.name {
            if let Some(set) = s.own.get_mut(n) {
                set.remove(&id);
                if set.is_empty() {
                    s.own.remove(n);
                }
            }
        }
        for n in &e.watching {
            if let Some(set) = s.watchers.get_mut(n) {
                set.remove(&id);
                if set.is_empty() {
                    s.watchers.remove(n);
                }
            }
        }
        e.name
    }

    fn account_of(&self, name: &str) -> Option<Uuid> {
        let s = self.lock();
        s.own.get(name)?.iter().find_map(|id| s.by_id.get(id)?.account)
    }

    fn tell_topic(&self, topic: &str, out: Out, to: &Audience) {
        let f = frame_of(&out);
        let s = self.lock();
        for id in s.watchers.get(topic).into_iter().flatten() {
            if let Some(e) = s.by_id.get(id).filter(|e| to.has(e.account)) {
                e.put_frame(f.clone());
            }
        }
    }
}

pub(crate) async fn run(db: PgPool, redis_url: &str, port: u16) -> anyhow::Result<()> {
    let client = redis::Client::open(redis_url)?;
    let redis = crate::connect_redis(redis_url).await;
    let (stop, shutdown) = watch::channel(false);
    let limits = crate::ratelimit::ByIp { redis: redis.clone(), rule: crate::ratelimit::events_rule };
    let admin_names: Vec<String> = std::env::var("ADMIN_NAMES")
        .unwrap_or_default()
        .split(',')
        .map(|n| n.trim().to_lowercase())
        .filter(|n| valid_name(n))
        .collect();
    let admins: Vec<Uuid> = crate::debug::admins_with_accounts(&db, admin_names).await?.into_iter().map(|a| a.id).collect();
    let health_redis = redis.clone();
    let gateway = Gateway::new(db, redis, client, shutdown, admins);
    let sockets = gateway.registry();

    let router = Router::new()
        .route("/health", get(move || crate::ready_health(health_redis.clone())))
        .merge(routes(gateway))
        .route_layer(axum::middleware::from_fn_with_state(limits, crate::ratelimit::by_ip))
        .layer(axum::middleware::map_response(crate::machine::served_by))
        .layer(axum::middleware::from_fn(crate::timings::http));

    let addr = crate::listen_on(port);
    log::info!("events on {addr}");
    crate::timings::serve();
    let listener = tokio::net::TcpListener::bind(addr).await?;
    axum::serve(listener, router)
        .with_graceful_shutdown(async move {
            crate::drain_on_signal().await;
            let _ = stop.send(true);
        })
        .await?;
    let deadline = Instant::now() + DRAIN_LIMIT;
    while !sockets.is_empty() && Instant::now() < deadline {
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    Ok(())
}

impl Gateway {
    pub(crate) fn new(db: PgPool, redis: Redis, client: redis::Client, shutdown: watch::Receiver<bool>, admins: Vec<Uuid>) -> Self {
        let host = std::env::var("HOSTNAME").ok().filter(|h| !h.trim().is_empty()).unwrap_or_else(|| "events".into());
        let (leaves, left) = mpsc::unbounded_channel();
        let g = Gateway {
            db,
            redis,
            client,
            shutdown,
            host: host.into(),
            next: Arc::new(AtomicU64::new(1)),
            registry: Registry::default(),
            refresh: Arc::new(Notify::new()),
            per_ip: IpSlots::new(MAX_SOCKETS_PER_IP),
            admins: admins.into(),
            gate: Arc::default(),
            ungated: Arc::default(),
            leaves,
            access: Access::default(),
            logins: OpenLogins::default(),
        };
        tokio::spawn(g.access.clone().keep(g.db.clone(), CHECK_EVERY, g.shutdown.clone()));
        tokio::spawn(g.logins.clone().keep(g.db.clone(), CHECK_EVERY, g.shutdown.clone()));
        tokio::spawn(tail(g.clone()));
        tokio::spawn(recheck(g.clone()));
        tokio::spawn(regate_missed(g.clone()));
        tokio::spawn(unmark(g.clone(), left));
        g
    }

    fn seat(&self, id: SocketId, sid: String, tx: mpsc::Sender<Frame>, kick: Arc<Notify>, name: Option<String>, account: Option<Uuid>) -> Seat {
        self.registry.insert(id, tx, kick, name, account);
        Seat { registry: self.registry.clone(), leaves: self.leaves.clone(), id, sid, going: false }
    }

    pub(crate) async fn sit(&self, tx: mpsc::Sender<Frame>, kick: Arc<Notify>, name: Option<String>, account: Option<Uuid>) -> Seat {
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        let sid = format!("{}:{id}", self.host);
        let seat = self.seat(id, sid.clone(), tx, kick, name.clone(), account);
        self.announce(id, &sid, name.as_deref(), account).await;
        seat
    }

    async fn announce(&self, id: SocketId, sid: &str, name: Option<&str>, account: Option<Uuid>) {
        match name {
            Some(n) => {
                self.mark_first(sid, n).await;
                self.tell_me(id, n).await;
                if let Some(account) = account {
                    self.tell_calls(id, account).await;
                }
            }
            None => {
                if let Some(e) = self.registry.lock().by_id.get(&id) {
                    e.put(Out::Me { name: None, presence: Presence::Offline, status: Status::default() });
                }
            }
        }
    }

    pub(crate) async fn reseat(&self, seat: &Seat, name: Option<String>, account: Option<Uuid>) {
        let id = seat.id;
        let (old, groups) = {
            let mut s = self.registry.lock();
            let Some(e) = s.by_id.get_mut(&id) else { return };
            let old = std::mem::replace(&mut e.name, name.clone());
            e.account = account;
            e.me = None;
            let groups: Vec<String> = e.watching.iter().filter_map(|w| group_topic(w)).map(str::to_owned).collect();
            if let Some(o) = &old {
                if let Some(set) = s.own.get_mut(o) {
                    set.remove(&id);
                    if set.is_empty() {
                        s.own.remove(o);
                    }
                }
            }
            if let Some(n) = &name {
                s.own.entry(n.clone()).or_default().insert(id);
            }
            (old, groups)
        };
        if let Some(o) = old.as_deref().filter(|o| Some(*o) != name.as_deref()) {
            self.mark_last(&seat.sid, o).await;
        }
        self.announce(id, &seat.sid, name.as_deref(), account).await;
        for group in groups {
            self.regate(&group, Some(id)).await;
        }
    }

    pub(crate) async fn retell(&self, seat: &Seat) {
        let (names, me, account) = {
            let mut s = self.registry.lock();
            let Some(e) = s.by_id.get_mut(&seat.id) else { return };
            e.told.clear();
            e.me = None;
            let names: Vec<String> = e.watching.iter().filter(|w| !is_topic(w)).cloned().collect();
            (names, e.name.clone(), e.account)
        };
        self.announce(seat.id, &seat.sid, me.as_deref(), account).await;
        for name in names {
            self.tell_word(seat.id, &name).await;
        }
    }

    pub(crate) async fn keep_alive(&self, seat: &Seat) {
        if let Some(n) = self.name_of(seat.id).await {
            self.touch(&seat.sid, &n).await;
        }
    }

    pub(crate) fn admitted(&self, seat: &Seat, key: &str) -> bool {
        self.registry.lock().watchers.get(key).is_some_and(|set| set.contains(&seat.id))
    }

    pub(crate) async fn told_all(&self, seat: &Seat, group: &str, mark: &str) -> bool {
        self.missed_nothing(seat, group, mark).await.unwrap_or_else(|e| {
            log::warn!("events: cannot read what {group} was told: {e}");
            false
        })
    }

    async fn missed_nothing(&self, seat: &Seat, group: &str, mark: &str) -> Result<bool, Box<dyn std::error::Error + Send + Sync>> {
        if !self.admitted(seat, &format!("{GROUP_TOPIC}{group}")) {
            return Ok(false);
        }
        let Some((name, account)) = self.registry.lock().by_id.get(&seat.id).map(|e| (e.name.clone(), e.account)) else { return Ok(false) };
        let mut r = self.redis.clone();
        let Some(since) = crate::visit_mark::open(&mut r, mark, group, account).await? else { return Ok(false) };
        let news: StreamRangeReply = r.xrange_count(EVENTS_KEY, &since, "+", TOLD_LOOK).await?;
        Ok(nothing_missed(&news.ids, group, &since, name.as_deref(), account) && !shown_in(&self.db, group, &renamed_to(&news.ids)).await?)
    }

    pub(crate) fn refreshes(&self) -> Arc<Notify> {
        self.refresh.clone()
    }

    pub(crate) async fn subscribe(&self, seat: &Seat, key: &str) {
        self.watch(seat.id, key).await;
    }

    pub(crate) async fn unsubscribe(&self, seat: &Seat, key: &str) {
        self.unwatch(seat.id, key).await;
    }

    pub(crate) fn access(&self) -> &Access {
        &self.access
    }

    pub(crate) fn logins(&self) -> &OpenLogins {
        &self.logins
    }

    fn heed(&self, entry: &StreamId) {
        let kind: Option<String> = entry.get("type");
        if kind.as_deref() == Some(LOGINS_ENDED) {
            if let Some(account) = entry.get::<String>("name").and_then(|id| Uuid::parse_str(&id).ok()) {
                self.logins.ended(account);
            }
            return;
        }
        if !matches!(kind.as_deref(), Some("group" | "group_tell")) {
            return;
        }
        if let (Some(group), Some(what)) = (entry.get::<String>("name"), entry.get::<String>("what")) {
            if may_end_access(&what) {
                self.access.changed(&group);
            }
        }
    }

    pub(crate) fn registry(&self) -> Registry {
        self.registry.clone()
    }

    async fn eval(&self, script: &str, sid: &str, name: &str) -> Result<i64, redis::RedisError> {
        let mut r = self.redis.clone();
        redis::cmd("EVAL")
            .arg(script)
            .arg(2)
            .arg(presence::seen_key(name))
            .arg(EVENTS_KEY)
            .arg(sid)
            .arg(presence::now_ms())
            .arg(name)
            .arg(SEEN_WINDOW_MS)
            .arg(SEEN_TTL_SECS)
            .arg(EVENTS_KEEP)
            .query_async(&mut r)
            .await
    }

    async fn mark_first(&self, sid: &str, name: &str) {
        match self.eval(FIRST_IN, sid, name).await {
            Ok(1) => log::info!("{name}: here"),
            Ok(_) => {}
            Err(e) => log::warn!("{name}: cannot mark here: {e}"),
        }
    }

    async fn mark_last(&self, sid: &str, name: &str) {
        match self.eval(LAST_OUT, sid, name).await {
            Ok(0) => log::info!("{name}: gone"),
            Ok(_) => {}
            Err(e) => log::warn!("{name}: cannot unmark: {e}"),
        }
    }

    async fn touch(&self, sid: &str, name: &str) {
        let mut r = self.redis.clone();
        let key = presence::seen_key(name);
        let res: Result<(), redis::RedisError> = redis::pipe()
            .atomic()
            .zadd(&key, sid, presence::now_ms())
            .ignore()
            .expire(&key, SEEN_TTL_SECS)
            .ignore()
            .query_async(&mut r)
            .await;
        if let Err(e) = res {
            log::warn!("{name}: cannot refresh: {e}");
        }
    }

    async fn word(&self, name: &str, want_status: bool) -> Result<(Presence, Status), (Presence, Status)> {
        let mut r = self.redis.clone();
        let here = presence::here(&mut r, name).await;
        let seen = *here.as_ref().unwrap_or(&false);
        let status = if want_status || seen { presence::status_of(&self.db, name).await } else { Ok(Status::default()) };
        let set = *status.as_ref().unwrap_or(&Status::default());
        let word = (presence::derive(seen, set), set);
        match (here, status) {
            (Ok(_), Ok(_)) => Ok(word),
            (here, status) => {
                log::warn!("{name}: cannot read who is here: {:?} {:?}", here.err(), status.err());
                Err(word)
            }
        }
    }

    async fn push(&self, name: &str) {
        let Ok((word, status)) = self.word(name, true).await else { return };
        let mut s = self.registry.lock();
        let watchers: Vec<SocketId> = s.watchers.get(name).into_iter().flatten().copied().collect();
        let own: Vec<SocketId> = s.own.get(name).into_iter().flatten().copied().collect();
        for id in watchers {
            if let Some(e) = s.by_id.get_mut(&id) {
                if e.told.get(name) != Some(&word) {
                    e.told.insert(name.to_owned(), word);
                    e.put(Out::Presence { name: name.to_owned(), presence: word });
                }
            }
        }
        for id in own {
            if let Some(e) = s.by_id.get_mut(&id) {
                if e.me != Some((word, status)) {
                    e.me = Some((word, status));
                    e.put(Out::Me { name: Some(name.to_owned()), presence: word, status });
                }
            }
        }
    }

    async fn tell(&self, names: &[&str], out: Out) {
        let f = frame_of(&out);
        let s = self.registry.lock();
        let mut told: HashSet<SocketId> = HashSet::new();
        for name in names {
            for id in s.own.get(*name).into_iter().flatten() {
                if told.insert(*id) {
                    if let Some(e) = s.by_id.get(id) {
                        e.put_frame(f.clone());
                    }
                }
            }
        }
    }

    async fn tell_topic(&self, topic: &str, out: Out, to: &Audience) {
        self.registry.tell_topic(topic, out, to);
    }

    fn tell_elsewhere(&self, names: &[String], topic: &str, out: Out) {
        let f = frame_of(&out);
        let s = self.registry.lock();
        let there = s.watchers.get(topic);
        for id in names.iter().filter_map(|name| s.own.get(name)).flatten() {
            if there.is_some_and(|there| there.contains(id)) {
                continue;
            }
            if let Some(e) = s.by_id.get(id) {
                e.put_frame(f.clone());
            }
        }
    }

    async fn group_gate(&self, group: &str, accounts: &[Uuid]) -> Result<Option<GroupGate>, sqlx::Error> {
        let row: Option<(bool, bool, Vec<Uuid>)> = sqlx::query_as(
            "SELECT g.public, g.adult_content,
                    ARRAY(SELECT m.user_id FROM memberships m WHERE m.group_name = g.name AND m.user_id = ANY($2))
             FROM groups g WHERE g.name = $1",
        )
        .bind(group)
        .bind(accounts)
        .fetch_optional(&self.db)
        .await?;
        Ok(row.map(|(public, adult, members)| GroupGate { public, adult, members }))
    }

    fn ungated(&self) -> std::sync::MutexGuard<'_, HashSet<String>> {
        self.ungated.lock().unwrap_or_else(|e| e.into_inner())
    }

    async fn regate(&self, group: &str, only: Option<SocketId>) {
        if let Err(e) = self.gate_watchers(group, only).await {
            log::warn!("events: cannot read who may watch {group}, trying again: {e}");
            self.ungated().insert(group.to_owned());
        }
    }

    async fn regate_missed(&self) {
        let missed: Vec<String> = self.ungated().iter().cloned().collect();
        for group in missed {
            self.ungated().remove(&group);
            if self.gate_watchers(&group, None).await.is_err() {
                self.ungated().insert(group);
                return;
            }
            log::info!("events: read who may watch {group} after all");
        }
    }

    async fn gate_watchers(&self, group: &str, only: Option<SocketId>) -> Result<(), sqlx::Error> {
        let _gate = self.gate.lock().await;
        let topic = format!("{GROUP_TOPIC}{group}");
        let wanting: Vec<(SocketId, Option<Uuid>)> = {
            let s = self.registry.lock();
            match only {
                Some(id) => s.by_id.get(&id).filter(|e| e.watching.contains(&topic)).map(|e| (id, e.account)).into_iter().collect(),
                None => s.by_id.iter().filter(|(_, e)| e.watching.contains(&topic)).map(|(id, e)| (*id, e.account)).collect(),
            }
        };
        if wanting.is_empty() {
            return Ok(());
        }
        let accounts: Vec<Uuid> = wanting.iter().filter_map(|(_, a)| *a).collect::<HashSet<_>>().into_iter().collect();
        let read = self.group_gate(group, &accounts).await;
        let (gate, done) = match read {
            Ok(gate) => (gate, Ok(())),
            Err(e) => (None, Err(e)),
        };
        let mut s = self.registry.lock();
        for (id, account) in wanting {
            let still = s.by_id.get(&id).is_some_and(|e| e.watching.contains(&topic));
            if still && may_watch(gate.as_ref(), account, &self.admins) {
                s.watchers.entry(topic.clone()).or_default().insert(id);
            } else if let Some(set) = s.watchers.get_mut(&topic) {
                set.remove(&id);
                if set.is_empty() {
                    s.watchers.remove(&topic);
                }
            }
        }
        done
    }

    async fn name_of(&self, id: SocketId) -> Option<String> {
        self.registry.lock().by_id.get(&id).and_then(|e| e.name.clone())
    }

    async fn renamed(&self, old: &str, new: &str) {
        let f = frame_of(&Out::Renamed { name: old.to_owned(), to: new.to_owned() });
        let moved: Vec<SocketId> = {
            let mut s = self.registry.lock();
            let ids: Vec<SocketId> = s.own.remove(old).into_iter().flatten().collect();
            for id in &ids {
                if let Some(e) = s.by_id.get_mut(id) {
                    e.name = Some(new.to_owned());
                    e.me = None;
                    e.put_frame(f.clone());
                }
            }
            if !ids.is_empty() {
                s.own.entry(new.to_owned()).or_default().extend(ids.iter().copied());
            }
            let watchers: Vec<SocketId> = s.watchers.get(old).into_iter().flatten().copied().collect();
            for id in watchers.into_iter().filter(|id| !ids.contains(id)) {
                if let Some(e) = s.by_id.get(&id) {
                    e.put_frame(f.clone());
                }
            }
            ids
        };
        for id in &moved {
            let sid = format!("{}:{id}", self.host);
            self.mark_last(&sid, old).await;
            self.mark_first(&sid, new).await;
        }
        if !moved.is_empty() {
            self.push(new).await;
        }
    }

    async fn watch(&self, id: SocketId, name: &str) {
        let group = group_topic(name);
        {
            let mut s = self.registry.lock();
            let Some(e) = s.by_id.get_mut(&id) else { return };
            if !e.watching.contains(name) && e.watching.len() >= MAX_WATCHES {
                return;
            }
            if !e.watching.insert(name.to_owned()) {
                return;
            }
            if group.is_none() {
                s.watchers.entry(name.to_owned()).or_default().insert(id);
            }
        }
        if let Some(group) = group {
            self.regate(group, Some(id)).await;
            return;
        }
        if is_topic(name) {
            return;
        }
        self.tell_word(id, name).await;
    }

    async fn tell_word(&self, id: SocketId, name: &str) {
        let Ok((word, _)) = self.word(name, false).await else { return };
        let mut s = self.registry.lock();
        if let Some(e) = s.by_id.get_mut(&id) {
            if e.watching.contains(name) && e.told.get(name) != Some(&word) {
                e.told.insert(name.to_owned(), word);
                e.put(Out::Presence { name: name.to_owned(), presence: word });
            }
        }
    }

    async fn unwatch(&self, id: SocketId, name: &str) {
        let mut s = self.registry.lock();
        let Some(e) = s.by_id.get_mut(&id) else { return };
        if !e.watching.remove(name) {
            return;
        }
        e.told.remove(name);
        if let Some(set) = s.watchers.get_mut(name) {
            set.remove(&id);
            if set.is_empty() {
                s.watchers.remove(name);
            }
        }
    }

    async fn tell_me(&self, id: SocketId, name: &str) {
        let (word, status) = self.word(name, true).await.unwrap_or_else(|guess| guess);
        let mut s = self.registry.lock();
        if let Some(e) = s.by_id.get_mut(&id) {
            if e.me != Some((word, status)) {
                e.me = Some((word, status));
                e.put(Out::Me { name: Some(name.to_owned()), presence: word, status });
            }
        }
    }

    async fn tell_calls(&self, id: SocketId, account: Uuid) {
        let calls = match dm_calls::on_now(&self.db, &self.redis, account).await {
            Ok(calls) => calls,
            Err(e) => {
                log::warn!("events: cannot read the call that is on: {}", e.message());
                return;
            }
        };
        let s = self.registry.lock();
        let Some(e) = s.by_id.get(&id).filter(|e| e.account == Some(account)) else { return };
        for dm_calls::OnNow { caller, callee, what, data } in calls {
            e.put(Out::Call { caller, callee, what: what.to_owned(), data });
        }
    }

    async fn deliver(&self, entry: StreamId) {
        let (Some(kind), Some(name)): (Option<String>, Option<String>) = (entry.get("type"), entry.get("name")) else { return };
        match kind.as_str() {
            "status" | "seen" => self.push(&name).await,
            "renamed" => {
                let to: Option<String> = entry.get("to");
                if let Some(to) = to.filter(|to| valid_name(to) && *to != name) {
                    self.renamed(&name, &to).await;
                }
            }
            "dm" => {
                let (Some(from), Some(id), Some(text)): (Option<String>, Option<i64>, Option<String>) = (entry.get("from"), entry.get("id"), entry.get("text")) else { return };
                let at: i64 = entry.get("at").unwrap_or(0);
                let from_id: Option<String> = entry.get("from_id").filter(|id: &String| !id.is_empty());
                let images = crate::chat::split_pictures(entry.get("images"));
                let sizes = crate::chat::sizes_from(entry.get("sizes"));
                let video = crate::chat::Video::parse(entry.get::<String>("video").as_deref());
                let audio = crate::chat::Audio::parse(entry.get::<String>("audio").as_deref());
                let reply: Option<Value> = entry.get::<String>("reply").and_then(|r| serde_json::from_str(&r).ok());
                let mentions = crate::mentions::from_field(entry.get("mentions"));
                let call: Option<Value> = entry.get::<String>("call").and_then(|c| serde_json::from_str(&c).ok());
                let mascot: Option<String> = entry.get("mascot").filter(|m: &String| !m.is_empty());
                let kind = mascot.as_ref().map(|_| crate::dms::MASCOT_KIND);
                let sealed: Option<Value> = entry.get::<String>("sealed").and_then(|e| serde_json::from_str(&e).ok());
                let notice: Option<String> = entry.get("notice").filter(|n: &String| !n.is_empty());
                self.tell(&[&from, &name], Out::Dm { id, from: from.clone(), to: name.clone(), text, at, from_id, images, sizes, video, audio, reply, mentions, call, kind, mascot, sealed, notice }).await;
            }
            "shield_keys" => {
                let Some(user_id): Option<String> = entry.get("user_id") else { return };
                let kid: Option<String> = entry.get("kid").filter(|k: &String| !k.is_empty());
                let to: String = entry.get("to").unwrap_or_default();
                let mut names: Vec<&str> = vec![name.as_str()];
                names.extend(to.split(',').filter(|n| !n.is_empty()));
                self.tell(&names, Out::ShieldKeys { name: name.clone(), user_id, kid }).await;
            }
            "shield_unlock" => {
                let Some(what): Option<String> = entry.get("what").filter(|w: &String| w == "passkeys") else { return };
                self.tell(&[&name], Out::ShieldUnlock { what }).await;
            }
            "shield_link" => {
                let (Some(link_id), Some(state)): (Option<String>, Option<String>) = (entry.get("link_id"), entry.get("state")) else { return };
                if !crate::shield_link::FRAME_STATES.contains(&state.as_str()) {
                    return;
                }
                let epk: Option<String> = entry.get("epk").filter(|e: &String| !e.is_empty());
                let peer: Option<Value> = entry.get::<String>("peer").and_then(|p| serde_json::from_str(&p).ok());
                let via: Option<u8> = entry.get::<String>("via").and_then(|v| v.parse().ok());
                let reason: Option<String> = entry.get("reason").filter(|r: &String| !r.is_empty());
                self.tell(&[&name], Out::ShieldLink { link_id, state, epk, peer, via, reason }).await;
            }
            "dm_shield_req" => {
                let (Some(from), Some(state)): (Option<String>, Option<String>) = (entry.get("from"), entry.get("state")) else { return };
                if !crate::shield_optin::FRAME_STATES.contains(&state.as_str()) {
                    return;
                }
                let by: Option<String> = entry.get("by").filter(|b: &String| !b.is_empty());
                let at: Option<i64> = entry.get::<String>("at").and_then(|a| a.parse().ok());
                self.tell(&[&from, &name], Out::DmShieldReq { from: from.clone(), to: name.clone(), by, at, state }).await;
            }
            "dm_react" => {
                let (Some(from), Some(id), Some(emoji)): (Option<String>, Option<i64>, Option<String>) = (entry.get("from"), entry.get("id"), entry.get("emoji")) else { return };
                let on = entry.get::<String>("on").as_deref() == Some("1");
                self.tell(&[&from, &name], Out::DmReact { id, from: from.clone(), to: name.clone(), emoji, on }).await;
            }
            "dm_delete" => {
                let (Some(from), Some(id)): (Option<String>, Option<i64>) = (entry.get("from"), entry.get("id")) else { return };
                self.tell(&[&from, &name], Out::DmDelete { id, from: from.clone(), to: name.clone() }).await;
            }
            "dm_delete_many" => {
                let (Some(from), Some(ids)): (Option<String>, Option<String>) = (entry.get("from"), entry.get("ids")) else { return };
                let ids = parse_ids(&ids);
                if ids.is_empty() {
                    return;
                }
                self.tell(&[&from, &name], Out::DmDeleteMany { ids, from: from.clone(), to: name.clone() }).await;
            }
            "dm_embed" => {
                let (Some(from), Some(id)): (Option<String>, Option<i64>) = (entry.get("from"), entry.get("id")) else { return };
                let embed = crate::unfurl::parse_stored(entry.get::<String>("embed").as_deref());
                self.tell(&[&from, &name], Out::DmEmbed { id, from: from.clone(), to: name.clone(), embed }).await;
            }
            "dm_read" => {
                let (Some(peer), Some(id)): (Option<String>, Option<i64>) = (entry.get("peer"), entry.get("id")) else { return };
                let peer_id: Option<String> = entry.get("peer_id").filter(|id: &String| !id.is_empty());
                self.tell(&[&name], Out::DmRead { name: name.clone(), peer, id, peer_id }).await;
            }
            "notify" => {
                let (Some(kind), Some(to)): (Option<String>, Option<String>) = (entry.get("kind"), entry.get("to")) else { return };
                let Ok(Value::Object(to)) = serde_json::from_str::<Value>(&to) else { return };
                let at: i64 = entry.get("at").unwrap_or(0);
                let text: String = entry.get("text").unwrap_or_default();
                let verified = entry.get::<i64>("verified") == Some(1);
                let avatar: Option<i64> = entry.get("avatar");
                let actor: Option<String> = entry.get("actor").filter(|id: &String| !id.is_empty());
                let channel: Option<String> = entry.get("channel").filter(|channel: &String| !channel.is_empty());
                let sealed = entry.get::<String>("sealed").as_deref() == Some("1");
                for (login, id) in to {
                    let Some(id) = id.as_i64() else { continue };
                    let frame = Out::Notification {
                        to: login.clone(),
                        to_id: self.registry.account_of(&login),
                        id,
                        kind: kind.clone(),
                        name: name.clone(),
                        verified,
                        avatar,
                        at,
                        text: text.clone(),
                        actor: actor.clone(),
                        channel: channel.clone(),
                        sealed,
                    };
                    self.tell(&[&login], frame).await;
                }
            }
            "notify_read" => {
                let Some(id): Option<i64> = entry.get("id") else { return };
                self.tell(&[&name], Out::NotifyRead { name: name.clone(), id }).await;
            }
            "notify_removed" => {
                if let Some(to) = entry.get::<String>("to") {
                    let back: Vec<crate::notify::Back> = entry.get::<String>("back").and_then(|back| serde_json::from_str(&back).ok()).unwrap_or_default();
                    let stays: HashSet<i64> = back.iter().flat_map(|b| b.to.values().copied()).collect();
                    for crate::notify::Back { to, row } in back {
                        for (login, id) in to {
                            self.tell(&[&login], Out::NotifyBack { name: login.clone(), id, row: Some(row.clone()) }).await;
                        }
                    }
                    for (login, ids) in serde_json::from_str::<HashMap<String, Vec<i64>>>(&to).unwrap_or_default() {
                        for id in ids.into_iter().filter(|id| !stays.contains(id)) {
                            self.tell(&[&login], Out::NotifyRemoved { name: login.clone(), id }).await;
                        }
                    }
                    return;
                }
                let Some(id): Option<i64> = entry.get("id") else { return };
                self.tell(&[&name], Out::NotifyRemoved { name: name.clone(), id }).await;
            }
            "notify_back" => {
                let Some(id): Option<i64> = entry.get("id") else { return };
                self.tell(&[&name], Out::NotifyBack { name: name.clone(), id, row: None }).await;
            }
            "follows_changed" => {
                self.tell(&[&name], Out::FollowsChanged { to: name.clone(), to_id: self.registry.account_of(&name), by: entry.get("by") }).await;
            }
            "asks_changed" => {
                self.tell(&[&name], Out::AsksChanged { to: name.clone(), to_id: self.registry.account_of(&name) }).await;
            }
            "chat_read" => {
                let Some(channel): Option<String> = entry.get("channel") else { return };
                self.tell(&[&name], Out::ChatRead { name: name.clone(), channel, id: entry.get("id") }).await;
            }
            "group" => {
                let Some(what): Option<String> = entry.get("what") else { return };
                let data = entry
                    .get::<String>("data")
                    .and_then(|data| serde_json::from_str::<Value>(&data).ok())
                    .and_then(|data| match data {
                        Value::Object(map) => Some(map),
                        _ => None,
                    })
                    .unwrap_or_default();
                let to = Audience::of(entry.get("only"), entry.get("except"));
                let (before, after) = regate_around(&what, &data);
                if before {
                    self.regate(&name, None).await;
                }
                let topic = format!("{GROUP_TOPIC}{name}");
                if let Some(people) = entry.get::<String>("to").and_then(|people| serde_json::from_str::<Vec<String>>(&people).ok()) {
                    let data = match what.as_str() {
                        "channel_renamed" => data.clone(),
                        _ => data.get("who").map(|who| Map::from_iter([("who".to_owned(), who.clone())])).unwrap_or_default(),
                    };
                    self.tell_elsewhere(&people, &topic, Out::Group { group: name.clone(), what: what.clone(), data });
                }
                self.tell_topic(&topic, Out::Group { group: name.clone(), what, data }, &to).await;
                if after {
                    self.regate(&name, None).await;
                }
            }
            "group_tell" => {
                let Some(what): Option<String> = entry.get("what") else { return };
                let data = entry
                    .get::<String>("data")
                    .and_then(|data| match serde_json::from_str::<Value>(&data) {
                        Ok(Value::Object(map)) => Some(map),
                        _ => None,
                    })
                    .unwrap_or_default();
                let to: Vec<String> = entry.get::<String>("to").and_then(|to| serde_json::from_str(&to).ok()).unwrap_or_default();
                let to: Vec<&str> = to.iter().map(String::as_str).collect();
                self.tell(&to, Out::Group { group: name.clone(), what, data }).await;
            }
            "board_feed" | "board_post" | "board_post_removed" | "board_post_card" | "board_picture_removed" | "board_thread_state" | "board_counts" | "board_list" => {
                let Some(raw) = entry.get::<String>("data") else { return };
                let Ok(Value::Object(data)) = serde_json::from_str::<Value>(&raw) else { return };
                let board = entry.get::<String>("board").unwrap_or_else(|| name.clone());
                let slug = entry.get::<String>("slug").unwrap_or_default();
                let out = match kind.as_str() {
                    "board_feed" => Out::BoardFeed { data },
                    "board_post" => Out::BoardPost { data },
                    "board_post_removed" => Out::BoardPostRemoved { data },
                    "board_post_card" => Out::BoardPostCard { data },
                    "board_picture_removed" => Out::BoardPictureRemoved { data },
                    "board_counts" => Out::BoardCounts { data },
                    "board_list" => Out::BoardList { data },
                    _ => Out::BoardThreadState { data },
                };
                for topic in board_topics(&kind, &board, &slug) {
                    self.tell_topic(&topic, out.clone(), &Audience::default()).await;
                }
            }
            "call" => {
                let (Some(caller), Some(what)): (Option<String>, Option<String>) = (entry.get("caller"), entry.get("what")) else { return };
                let Some(data) = entry.get::<String>("data").and_then(|data| match serde_json::from_str::<Value>(&data) {
                    Ok(Value::Object(map)) => Some(map),
                    _ => None,
                }) else {
                    return;
                };
                self.tell(&[&caller, &name], Out::Call { caller: caller.clone(), callee: name.clone(), what, data }).await;
            }
            LOGINS_ENDED => {}
            other => log::debug!("events: unknown entry type {other}"),
        }
    }
}

pub(crate) fn routes(g: Gateway) -> Router {
    Router::new().route("/events", get(ws)).route("/online", get(online)).with_state(g)
}

async fn ws(State(g): State<Gateway>, headers: HeaderMap, upgrade: WebSocketUpgrade) -> axum::response::Response {
    let slot = match crate::ratelimit::forwarded_ip(&headers) {
        Some(ip) => match g.per_ip.take(ip) {
            Some(slot) => Some(slot),
            None => return crate::ratelimit::too_many(30, "too many event sockets from here"),
        },
        None => None,
    };
    upgrade
        .max_message_size(MAX_FRAME_BYTES)
        .max_frame_size(MAX_FRAME_BYTES)
        .read_buffer_size(4 * 1024)
        .on_upgrade(move |socket| crate::timings::session("ws", "/events", async move {
            let _slot = slot;
            handle(g, headers, socket).await
        }))
        .into_response()
}

async fn online(State(g): State<Gateway>) -> Json<Value> {
    Json(g.online())
}

impl Gateway {
    pub(crate) fn online(&self) -> Value {
        let s = self.registry.lock();
        let mut names: Vec<(&String, usize)> = s.own.iter().map(|(n, set)| (n, set.len())).collect();
        names.sort();
        Value::Object(names.into_iter().map(|(n, count)| (n.clone(), json!(count))).collect())
    }
}

async fn handle(g: Gateway, headers: HeaderMap, mut socket: WebSocket) {
    let Some(first) = first_text(&mut socket).await else { return };
    let Ok(In::Hello) = serde_json::from_str::<In>(&first) else {
        let _ = send(&mut socket, &Out::Error { error: "say hello first" }).await;
        return;
    };
    let mut login = g.logins.hold(session_hash(&headers), None);
    let me: Option<Account> = whoami(&g.db, &headers).await.unwrap_or_else(|e| {
        log::warn!("events: cannot read the login: {e}");
        None
    });
    let account = me.as_ref().map(|a| a.id);
    login.belongs_to(account);
    let name = me.map(|a| a.name);

    let id = g.next.fetch_add(1, Ordering::Relaxed);
    let sid = format!("{}:{id}", g.host);
    let (tx, mut rx) = mpsc::channel::<Frame>(OUT_QUEUE);
    let kick = Arc::new(Notify::new());
    let mut seat = g.seat(id, sid.clone(), tx, kick.clone(), name.clone(), account);
    match &name {
        Some(n) => {
            g.mark_first(&sid, n).await;
            g.tell_me(id, n).await;
        }
        None => {
            if send(&mut socket, &Out::Me { name: None, presence: Presence::Offline, status: Status::default() }).await.is_err() {
                return;
            }
        }
    }
    log::info!("events: {} joined", name.as_deref().unwrap_or("nobody"));
    let named = name.is_some();
    drop(name);

    let mut beat = Heartbeat::standard();
    let mut shutdown = g.shutdown.clone();
    let refresh = g.refresh.clone();
    let mut frames = (Instant::now(), 0u32);
    loop {
        if login.over() {
            close_for_login(&mut socket).await;
            break;
        }
        tokio::select! {
            _ = login.rung() => {}
            out = rx.recv() => match out {
                Some(out) => if send_frame(&mut socket, out).await.is_err() { break; },
                None => break,
            },
            _ = kick.notified() => {
                log::info!("events: {} fell {OUT_QUEUE} frames behind, dropping", g.name_of(id).await.as_deref().unwrap_or("nobody"));
                let behind = Message::Close(Some(CloseFrame { code: 1013, reason: "behind".into() }));
                let _ = tokio::time::timeout(SEND_TIMEOUT, socket.send(behind)).await;
                break;
            }
            incoming = socket.recv() => {
                beat.heard();
                crate::timings::heard(&incoming);
                let text = match incoming {
                    Some(Ok(Message::Text(text))) => text.to_string(),
                    Some(Ok(Message::Close(_))) | Some(Err(_)) | None => break,
                    _ => continue,
                };
                if frames.0.elapsed() >= Duration::from_secs(60) {
                    frames = (Instant::now(), 0);
                }
                frames.1 += 1;
                if frames.1 > MAX_WATCH_FRAMES_PER_MIN {
                    continue;
                }
                match serde_json::from_str::<In>(&text) {
                    Ok(In::Watch { name: n }) => {
                        let n = n.trim().to_lowercase();
                        if valid_name(&n) || group_topic(&n).is_some() || board_topic(&n) { g.watch(id, &n).await; }
                    }
                    Ok(In::Unwatch { name: n }) => g.unwatch(id, &n.trim().to_lowercase()).await,
                    _ => {}
                }
            }
            b = beat.next() => {
                if b == Beat::Silent {
                    log::info!("events: {} went silent, dropping", g.name_of(id).await.as_deref().unwrap_or("nobody"));
                    break;
                }
                if !ping(&mut socket).await { break; }
                if named { if let Some(n) = g.name_of(id).await { g.touch(&sid, &n).await; } }
            }
            _ = refresh.notified() => {
                if named { if let Some(n) = g.name_of(id).await { g.touch(&sid, &n).await; } }
            }
            _ = shutdown.changed() => {
                seat.going = true;
                let goodbye = Message::Close(Some(CloseFrame { code: 1001, reason: "draining".into() }));
                let _ = tokio::time::timeout(SEND_TIMEOUT, socket.send(goodbye)).await;
                break;
            }
        }
    }

    log::info!("events: {} left", g.name_of(id).await.as_deref().unwrap_or("nobody"));
}

async fn unmark(g: Gateway, mut left: mpsc::UnboundedReceiver<Left>) {
    while let Some((sid, name)) = left.recv().await {
        g.mark_last(&sid, &name).await;
    }
}

async fn tail(g: Gateway) {
    let config = crate::socket::blocking_config(READ_BLOCK_MS);
    let mut last = format!("{}-0", presence::now_ms() - REPLAY_MS);
    loop {
        if *g.shutdown.borrow() {
            return;
        }
        let mut con = match g.client.get_multiplexed_async_connection_with_config(&config).await {
            Ok(con) => con,
            Err(e) => {
                log::warn!("events: redis: {e}");
                tokio::time::sleep(Duration::from_secs(1)).await;
                continue;
            }
        };
        g.refresh.notify_waiters();
        let options = StreamReadOptions::default().block(READ_BLOCK_MS).count(100);
        loop {
            if *g.shutdown.borrow() {
                return;
            }
            let events_key = crate::slots::key(EVENTS_KEY);
            let reply: Option<StreamReadReply> = match con.xread_options(&[events_key.as_ref()], &[&last], &options).await {
                Ok(reply) => reply,
                Err(e) => {
                    log::warn!("events: xread: {e}");
                    tokio::time::sleep(Duration::from_secs(1)).await;
                    break;
                }
            };
            let Some(reply) = reply else { continue };
            for stream in reply.keys {
                for entry in &stream.ids {
                    g.heed(entry);
                }
                for entry in stream.ids {
                    last = entry.id.clone();
                    g.deliver(entry).await;
                }
            }
        }
    }
}

async fn recheck(g: Gateway) {
    let mut tick = tokio::time::interval(RECHECK_EVERY);
    tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    tick.tick().await;
    loop {
        tick.tick().await;
        if *g.shutdown.borrow() {
            return;
        }
        let names: Vec<String> = {
            let s = g.registry.lock();
            s.watchers.keys().filter(|n| !is_topic(n)).chain(s.own.keys()).cloned().collect::<HashSet<_>>().into_iter().collect()
        };
        for name in names {
            g.push(&name).await;
        }
    }
}

async fn regate_missed(g: Gateway) {
    let mut tick = tokio::time::interval(REGATE_EVERY);
    tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    loop {
        tick.tick().await;
        if *g.shutdown.borrow() {
            return;
        }
        g.regate_missed().await;
    }
}

fn board_topics(kind: &str, board: &str, slug: &str) -> Vec<String> {
    let thread = format!("board:{board}:{slug}");
    match kind {
        "board_feed" | "board_counts" | "board_list" => vec!["board:feed".to_owned()],
        "board_post_removed" | "board_picture_removed" | "board_thread_state" => vec!["board:feed".to_owned(), thread],
        _ => vec![thread],
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    fn seated(registry: &Registry, leaves: &mpsc::UnboundedSender<Left>, id: SocketId, name: Option<&str>) -> (Seat, mpsc::Receiver<Frame>, Arc<Notify>) {
        let (tx, rx) = mpsc::channel(OUT_QUEUE);
        let kick = Arc::new(Notify::new());
        registry.insert(id, tx, kick.clone(), name.map(str::to_owned), None);
        (Seat { registry: registry.clone(), leaves: leaves.clone(), id, sid: format!("h:{id}"), going: false }, rx, kick)
    }

    fn watch_raw(registry: &Registry, id: SocketId, topic: &str) {
        let mut s = registry.lock();
        s.by_id.get_mut(&id).unwrap().watching.insert(topic.to_owned());
        s.watchers.entry(topic.to_owned()).or_default().insert(id);
    }

    #[test]
    fn board_events_route_to_the_feed_and_the_thread() {
        assert_eq!(board_topics("board_feed", "b", "t"), vec!["board:feed"]);
        assert_eq!(board_topics("board_counts", "b", ""), vec!["board:feed"]);
        assert_eq!(board_topics("board_list", "", ""), vec!["board:feed"]);
        assert_eq!(board_topics("board_post_removed", "b", "t"), vec!["board:feed", "board:b:t"]);
        assert_eq!(board_topics("board_picture_removed", "b", "t"), vec!["board:feed", "board:b:t"]);
        assert_eq!(board_topics("board_post", "b", "t"), vec!["board:b:t"]);
        assert_eq!(board_topics("board_post_card", "b", "t"), vec!["board:b:t"]);
        assert_eq!(board_topics("board_thread_state", "b", "t"), vec!["board:feed", "board:b:t"]);
    }

    #[test]
    fn a_thread_state_change_reaches_catalog_watchers_and_thread_watchers() {
        let registry = Registry::default();
        let mut heard = Vec::new();
        for (id, topic) in [(1, "board:feed"), (2, "board:b:t"), (3, "board:b:other")] {
            let (tx, rx) = mpsc::channel(OUT_QUEUE);
            registry.insert(id, tx, Arc::new(Notify::new()), None, None);
            watch_raw(&registry, id, topic);
            heard.push(rx);
        }
        let mut data = serde_json::Map::new();
        data.insert("board".into(), Value::String("b".into()));
        data.insert("slug".into(), Value::String("t".into()));
        data.insert("archived".into(), Value::Bool(true));
        for topic in board_topics("board_thread_state", "b", "t") {
            registry.tell_topic(&topic, Out::BoardThreadState { data: data.clone() }, &Audience::default());
        }
        let got: Vec<bool> = heard.iter_mut().map(|rx| rx.try_recv().is_ok()).collect();
        assert_eq!(got, [true, true, false]);
    }

    #[test]
    fn a_counts_frame_reaches_feed_watchers_only_and_keeps_its_numbers() {
        let registry = Registry::default();
        let mut heard = Vec::new();
        for (id, topic) in [(1, "board:feed"), (2, "board:b:t")] {
            let (tx, rx) = mpsc::channel(OUT_QUEUE);
            registry.insert(id, tx, Arc::new(Notify::new()), None, None);
            watch_raw(&registry, id, topic);
            heard.push(rx);
        }
        let Value::Object(data) = serde_json::json!({ "board": "b", "threads": 3, "posts": 40, "images": 12, "archived": 7, "at": 1000 }) else { unreachable!() };
        let out = Out::BoardCounts { data };
        assert_eq!(
            serde_json::to_value(&out).unwrap(),
            serde_json::json!({ "type": "board_counts", "board": "b", "threads": 3, "posts": 40, "images": 12, "archived": 7, "at": 1000 })
        );
        for topic in board_topics("board_counts", "b", "") {
            registry.tell_topic(&topic, out.clone(), &Audience::default());
        }
        let got: Vec<bool> = heard.iter_mut().map(|rx| rx.try_recv().is_ok()).collect();
        assert_eq!(got, [true, false]);
    }

    #[test]
    fn a_seat_gives_back_its_registry_entry_and_its_presence_when_dropped() {
        let registry = Registry::default();
        let (leaves, mut left) = mpsc::unbounded_channel();
        let (seat, _rx, _) = seated(&registry, &leaves, 1, Some("ann"));
        watch_raw(&registry, 1, "bob");
        watch_raw(&registry, 1, "board:feed");
        drop(seat);
        assert!(registry.is_empty());
        let s = registry.lock();
        assert!(s.own.is_empty() && s.watchers.is_empty(), "no index keeps a socket that is gone");
        drop(s);
        assert_eq!(left.try_recv().unwrap(), ("h:1".to_owned(), "ann".to_owned()));
    }

    #[test]
    fn a_seat_left_by_a_restart_does_not_say_gone_and_a_nameless_one_says_nothing() {
        let registry = Registry::default();
        let (leaves, mut left) = mpsc::unbounded_channel();
        let (mut seat, _rx, _) = seated(&registry, &leaves, 1, Some("ann"));
        seat.going = true;
        drop(seat);
        let (seat, _rx, _) = seated(&registry, &leaves, 2, None);
        drop(seat);
        assert!(registry.is_empty());
        assert!(left.try_recv().is_err());
    }

    #[tokio::test]
    async fn a_handler_that_panics_or_is_killed_is_unseated() {
        let registry = Registry::default();
        let (leaves, mut left) = mpsc::unbounded_channel();
        let (r, l) = (registry.clone(), leaves.clone());
        let died = tokio::spawn(async move {
            let _seat = seated(&r, &l, 1, Some("ann"));
            watch_raw(&r, 1, "bob");
            tokio::task::yield_now().await;
            panic!("a handler fell over mid join");
        })
        .await;
        assert!(died.is_err());
        assert!(registry.is_empty());
        assert_eq!(left.recv().await.unwrap().1, "ann");

        let (r, l) = (registry.clone(), leaves.clone());
        let (sat, told) = tokio::sync::oneshot::channel();
        let killed = tokio::spawn(async move {
            let _seat = seated(&r, &l, 2, Some("bob"));
            let _ = sat.send(());
            std::future::pending::<()>().await;
        });
        told.await.unwrap();
        assert!(!registry.is_empty());
        killed.abort();
        let _ = killed.await;
        assert!(registry.is_empty());
        assert_eq!(left.recv().await.unwrap().1, "bob");
    }

    #[test]
    fn a_thousand_sockets_flapping_leave_an_empty_registry() {
        let registry = Registry::default();
        let (leaves, mut left) = mpsc::unbounded_channel();
        for id in 0..1000 {
            let (seat, _rx, _) = seated(&registry, &leaves, id, Some(if id % 2 == 0 { "ann" } else { "bob" }));
            watch_raw(&registry, id, "carol");
            drop(seat);
        }
        assert!(registry.is_empty());
        assert!(registry.lock().watchers.is_empty());
        let mut n = 0;
        while left.try_recv().is_ok() {
            n += 1;
        }
        assert_eq!(n, 1000);
    }

    #[test]
    fn a_socket_that_stops_reading_is_kicked_not_buffered_forever() {
        let registry = Registry::default();
        let (leaves, _left) = mpsc::unbounded_channel();
        let (_seat, mut rx, kick) = seated(&registry, &leaves, 1, None);
        let s = registry.lock();
        let e = s.by_id.get(&1).unwrap();
        for _ in 0..OUT_QUEUE {
            e.put(Out::Presence { name: "ann".into(), presence: Presence::Online });
        }
        let kicked = kick.notified();
        tokio::pin!(kicked);
        assert!(futures_poll(kicked.as_mut()).is_pending(), "a full queue is not yet a kick");
        e.put(Out::Presence { name: "ann".into(), presence: Presence::Online });
        assert!(futures_poll(kicked.as_mut()).is_ready(), "one past the queue is");
        drop(s);
        let mut queued = 0;
        while rx.try_recv().is_ok() {
            queued += 1;
        }
        assert_eq!(queued, OUT_QUEUE, "the queue holds what it holds and no more");
    }

    fn futures_poll<F: std::future::Future>(f: std::pin::Pin<&mut F>) -> std::task::Poll<F::Output> {
        let waker = std::task::Waker::noop();
        f.poll(&mut std::task::Context::from_waker(waker))
    }

    #[test]
    fn a_group_topic_is_not_a_name() {
        assert_eq!(group_topic("group:gaming-0042"), Some("gaming-0042"));
        assert_eq!(group_topic("group:"), None);
        assert_eq!(group_topic("group:Has Space"), None);
        assert_eq!(group_topic("gaming-0042"), None);
        assert!(is_topic("group:gaming-0042"));
        assert!(!is_topic("billy"));
        assert!(!valid_name("group:gaming-0042"));
    }

    #[test]
    fn only_members_and_site_admins_watch_a_closed_group() {
        let (member, admin, stranger) = (Uuid::from_u128(1), Uuid::from_u128(2), Uuid::from_u128(3));
        let admins = [admin];
        let gate = |public, adult| GroupGate { public, adult, members: vec![member] };
        let open = gate(true, false);
        for who in [None, Some(member), Some(admin), Some(stranger)] {
            assert!(may_watch(Some(&open), who, &admins), "{who:?}");
        }
        for (public, adult) in [(true, true), (false, false), (false, true)] {
            let closed = gate(public, adult);
            assert!(!may_watch(Some(&closed), None, &admins), "{public} {adult}");
            assert!(!may_watch(Some(&closed), Some(stranger), &admins), "{public} {adult}");
            assert!(may_watch(Some(&closed), Some(member), &admins), "{public} {adult}");
            assert!(may_watch(Some(&closed), Some(admin), &admins), "{public} {adult}");
        }
        assert!(!may_watch(None, Some(admin), &admins), "a group that is gone or unreadable lets nobody watch");
    }

    #[test]
    fn a_fact_kept_to_some_is_heard_by_them_alone() {
        let (seer, other) = (Uuid::from_u128(1), Uuid::from_u128(2));
        let ids = Some(json!([seer]).to_string());
        for who in [None, Some(seer), Some(other)] {
            assert!(Audience::of(None, None).has(who), "{who:?}");
            assert!(!Audience::of(Some("[]".into()), None).has(who), "{who:?}");
            assert!(!Audience::of(Some("not json".into()), None).has(who), "an audience that cannot be read is nobody");
        }
        let kept = Audience::of(ids.clone(), None);
        assert!(kept.has(Some(seer)));
        assert!(!kept.has(Some(other)));
        assert!(!kept.has(None), "nobody signed out hears a kept fact");
        let rest = Audience::of(None, ids);
        assert!(!rest.has(Some(seer)), "someone told on their own is not told twice");
        assert!(rest.has(Some(other)) && rest.has(None));
    }

    #[test]
    fn nothing_was_missed_only_when_every_fact_since_is_there_and_none_was_for_this_reader() {
        let me = Uuid::from_u128(1);
        let entry = |id: &str, fields: &[(&str, &str)]| StreamId {
            id: id.into(),
            map: fields.iter().map(|(k, v)| ((*k).to_owned(), redis::Value::BulkString(v.as_bytes().to_vec()))).collect(),
            ..Default::default()
        };
        let read = || entry("5-0", &[("type", "group"), ("name", "club"), ("what", "title")]);
        let sees = |after: Vec<StreamId>| nothing_missed(&[vec![read()], after].concat(), "club", "5-0", Some("ann"), Some(me));
        let (mine, theirs) = (json!([me]).to_string(), json!([Uuid::from_u128(2)]).to_string());
        assert!(sees(vec![]), "the newest fact is the one the answer was read after");
        for (why, whole, fields) in [
            ("a rename of the group", false, vec![("type", "group"), ("name", "club"), ("what", "title")]),
            ("another group", true, vec![("type", "group"), ("name", "other"), ("what", "title")]),
            ("a fact kept to others", true, vec![("type", "group"), ("name", "club"), ("what", "channel"), ("only", &theirs)]),
            ("a fact kept to me too", false, vec![("type", "group"), ("name", "club"), ("what", "channel"), ("only", &mine)]),
            ("a fact told to me apart", true, vec![("type", "group"), ("name", "club"), ("what", "channel_order"), ("except", &mine)]),
            ("a word to me", false, vec![("type", "group_tell"), ("name", "club"), ("what", "left"), ("to", r#"["ann"]"#)]),
            ("a word to someone else", true, vec![("type", "group_tell"), ("name", "club"), ("what", "left"), ("to", r#"["bob"]"#)]),
            ("someone's new name, looked up apart", true, vec![("type", "renamed"), ("name", "bob"), ("to", "rob")]),
            ("someone coming", true, vec![("type", "seen"), ("name", "club"), ("here", "1")]),
        ] {
            assert_eq!(sees(vec![entry("6-0", &fields)]), whole, "{why}");
        }
        assert!(!nothing_missed(&[], "club", "5-0", Some("ann"), Some(me)), "no facts kept at all");
        assert!(!nothing_missed(&[entry("6-0", &[("type", "seen")])], "club", "5-0", Some("ann"), Some(me)), "the one it was read after is gone, others may be too");
        assert!(!sees((0..TOLD_LOOK).map(|n| entry(&format!("6-{n}"), &[("type", "seen")])).collect()), "more than are looked through");
    }

    #[test]
    fn a_kept_voice_fact_reaches_only_the_watchers_who_see_the_channel() {
        let registry = Registry::default();
        let (seer, other) = (Uuid::from_u128(1), Uuid::from_u128(2));
        let topic = "group:vip-0001";
        let mut heard = Vec::new();
        for (id, account) in [(1, Some(seer)), (2, Some(other)), (3, None)] {
            let (tx, rx) = mpsc::channel(OUT_QUEUE);
            registry.insert(id, tx, Arc::new(Notify::new()), None, account);
            watch_raw(&registry, id, topic);
            heard.push(rx);
        }
        let fact = |what: &str| {
            let mut data = serde_json::Map::new();
            data.insert("who".into(), Value::String("alice".into()));
            data.insert("channel".into(), Value::String("staff".into()));
            Out::Group { group: "vip-0001".into(), what: what.to_owned(), data }
        };
        registry.tell_topic(topic, fact("voice"), &Audience::of(Some(json!([seer]).to_string()), None));
        let got: Vec<bool> = heard.iter_mut().map(|rx| rx.try_recv().is_ok()).collect();
        assert_eq!(got, [true, false, false], "a kept channel's fact");
        registry.tell_topic(topic, fact("voice_left"), &Audience::default());
        let got: Vec<bool> = heard.iter_mut().map(|rx| rx.try_recv().is_ok()).collect();
        assert_eq!(got, [true, true, true], "an open channel's fact");
    }

    #[test]
    fn a_change_of_who_may_watch_is_checked_on_the_right_side_of_its_fact() {
        let none = Map::new();
        let fact = |public: bool| Map::from_iter([("public".to_owned(), Value::Bool(public))]);
        assert_eq!(regate_around("adult", &none), (true, false));
        assert_eq!(regate_around("access", &fact(true)), (true, false));
        assert_eq!(regate_around("access", &fact(false)), (false, true));
        assert_eq!(regate_around("shield", &none), (true, false));
        assert_eq!(regate_around("epoch", &none), (false, false));
        assert_eq!(regate_around("sealed", &none), (false, false));
        assert_eq!(regate_around("joined", &none), (true, false));
        assert_eq!(regate_around("left", &none), (false, true));
        assert_eq!(regate_around("banned", &none), (false, true));
        assert_eq!(regate_around("deleted", &none), (false, true));
        assert_eq!(regate_around("voice", &none), (false, false));
        assert_eq!(regate_around("held", &none), (false, false));
    }

    #[test]
    fn a_dm_delete_many_frame_lists_the_lines_and_both_sides() {
        let text = serde_json::to_string(&Out::DmDeleteMany { ids: parse_ids("4,9,x,,12"), from: "alice".into(), to: "billy".into() }).unwrap();
        let back: Value = serde_json::from_str(&text).unwrap();
        assert_eq!(back, serde_json::json!({ "type": "dm_delete_many", "ids": [4, 9, 12], "from": "alice", "to": "billy" }));
    }

    #[test]
    fn a_dm_delete_frame_names_the_line_and_both_sides() {
        let text = serde_json::to_string(&Out::DmDelete { id: 12, from: "alice".into(), to: "billy".into() }).unwrap();
        let back: Value = serde_json::from_str(&text).unwrap();
        assert_eq!(back, serde_json::json!({ "type": "dm_delete", "id": 12, "from": "alice", "to": "billy" }));
    }

    #[test]
    fn a_shield_request_frame_names_both_sides_and_the_state() {
        let text = serde_json::to_string(&Out::DmShieldReq { from: "alice".into(), to: "billy".into(), by: Some("alice".into()), at: Some(5), state: "pending".into() }).unwrap();
        let back: Value = serde_json::from_str(&text).unwrap();
        assert_eq!(back, serde_json::json!({ "type": "dm_shield_req", "from": "alice", "to": "billy", "by": "alice", "at": 5, "state": "pending" }));
        let gone = serde_json::to_string(&Out::DmShieldReq { from: "billy".into(), to: "alice".into(), by: None, at: None, state: "none".into() }).unwrap();
        assert_eq!(serde_json::from_str::<Value>(&gone).unwrap(), serde_json::json!({ "type": "dm_shield_req", "from": "billy", "to": "alice", "by": null, "at": null, "state": "none" }));
    }

    #[test]
    fn a_shield_unlock_frame_names_only_what_changed() {
        let text = serde_json::to_string(&Out::ShieldUnlock { what: "passkeys".into() }).unwrap();
        let back: serde_json::Value = serde_json::from_str(&text).unwrap();
        assert_eq!(back, serde_json::json!({ "type": "shield_unlock", "what": "passkeys" }));
    }

    #[test]
    fn a_shield_link_frame_carries_no_ciphertext() {
        let peer = serde_json::json!({ "device": "Safari on iPhone", "place": "Chicago, US", "at": 1 });
        let text = serde_json::to_string(&Out::ShieldLink { link_id: "TExM".into(), state: "joined".into(), epk: Some("epk".into()), peer: Some(peer.clone()), via: Some(1), reason: None }).unwrap();
        let back: Value = serde_json::from_str(&text).unwrap();
        assert_eq!(back, serde_json::json!({ "type": "shield_link", "link_id": "TExM", "state": "joined", "epk": "epk", "peer": peer, "via": 1 }));
        let gone = serde_json::to_string(&Out::ShieldLink { link_id: "TExM".into(), state: "gone".into(), epk: None, peer: None, via: None, reason: Some("mismatch".into()) }).unwrap();
        assert!(!gone.contains("\"ct\"") && !gone.contains("\"iv\"") && gone.contains("mismatch"));
    }

    #[test]
    fn a_shield_keys_frame_says_null_when_keys_are_gone() {
        let text = serde_json::to_string(&Out::ShieldKeys { name: "alice".into(), user_id: "u1".into(), kid: None }).unwrap();
        let back: Value = serde_json::from_str(&text).unwrap();
        assert_eq!(back, serde_json::json!({ "type": "shield_keys", "name": "alice", "user_id": "u1", "kid": null }));
    }

    #[test]
    fn a_plain_dm_frame_is_unchanged_and_a_sealed_one_carries_its_envelope() {
        let dm = |sealed: Option<Value>, notice: Option<String>| Out::Dm {
            id: 1,
            from: "a".into(),
            to: "b".into(),
            text: "hi".into(),
            at: 2,
            from_id: None,
            images: vec![],
            sizes: Default::default(),
            video: None,
            audio: None,
            reply: None,
            mentions: vec![],
            call: None,
            kind: None,
            mascot: None,
            sealed,
            notice,
        };
        let plain: Value = serde_json::from_str(&serde_json::to_string(&dm(None, None)).unwrap()).unwrap();
        assert_eq!(plain, serde_json::json!({ "type": "dm", "id": 1, "from": "a", "to": "b", "text": "hi", "at": 2 }));
        let sealed: Value = serde_json::from_str(&serde_json::to_string(&dm(Some(serde_json::json!({ "v": 1 })), Some("shield_on".into()))).unwrap()).unwrap();
        assert_eq!(sealed["sealed"]["v"], 1);
        assert_eq!(sealed["notice"], "shield_on");
    }

    #[test]
    fn a_group_frame_spreads_the_change() {
        let mut data = serde_json::Map::new();
        data.insert("who".into(), Value::String("alice".into()));
        data.insert("members".into(), Value::from(3));
        let text = serde_json::to_string(&Out::Group { group: "vip-0001".into(), what: "joined".into(), data }).unwrap();
        let back: Value = serde_json::from_str(&text).unwrap();
        assert_eq!(back["type"], "group");
        assert_eq!(back["group"], "vip-0001");
        assert_eq!(back["what"], "joined");
        assert_eq!(back["who"], "alice");
        assert_eq!(back["members"], 3);
    }

    #[tokio::test]
    #[ignore]
    async fn an_invisible_person_is_not_called_online_when_the_database_fails() {
        let (db, g, _stop) = on_one_connection().await;
        let name = format!("evi-{}", std::process::id());
        let id = crate::auth::tests::row(&db, &name, Some("h")).await;
        sqlx::query("UPDATE users SET status = 'invisible' WHERE id = $1").bind(id).execute(&db).await.unwrap();
        g.mark_first("evi:1", &name).await;
        let (tx, mut rx) = mpsc::channel(OUT_QUEUE);
        let seat = g.sit(tx, Arc::new(Notify::new()), None, None).await;
        let mut heard = Vec::new();
        g.subscribe(&seat, &name).await;
        let held = g.db.acquire().await.unwrap();
        g.push(&name).await;
        drop(held);
        g.push(&name).await;
        while let Ok(frame) = rx.try_recv() {
            let frame: Value = serde_json::from_str(&frame).unwrap();
            if frame["type"] == "presence" {
                heard.push(frame["presence"].as_str().unwrap().to_owned());
            }
        }
        g.mark_last("evi:1", &name).await;
        sqlx::query("DELETE FROM users WHERE id = $1").bind(id).execute(&db).await.unwrap();
        assert_eq!(heard, ["offline"]);
    }

    async fn on_one_connection() -> (PgPool, Gateway, watch::Sender<bool>) {
        let s = crate::test_state(crate::auth::tests::test_db().await, crate::shield::Config::from_vars(|_| None)).await;
        let url = std::env::var("TEST_DATABASE_URL").unwrap();
        let one = crate::db_pool::options().max_connections(1).acquire_timeout(Duration::from_secs(5)).connect(&url).await.unwrap();
        let (stop, shutdown) = watch::channel(false);
        let redis_url = std::env::var("REDIS_URL").unwrap_or_else(|_| "redis://127.0.0.1:6379/15".into());
        let gateway = Gateway::new(one, s.redis.clone(), redis::Client::open(redis_url).unwrap(), shutdown, Vec::new());
        (s.db, gateway, stop)
    }

    pub(crate) struct Ears {
        redis: Redis,
        names: Vec<String>,
        open: Vec<(Seat, mpsc::Receiver<Frame>)>,
        asked: i64,
        _stop: watch::Sender<bool>,
    }

    impl Ears {
        pub(crate) async fn of(names: &[&str]) -> Ears {
            let (_db, g, stop) = on_one_connection().await;
            let mut open = Vec::new();
            for name in names {
                let (tx, rx) = mpsc::channel(OUT_QUEUE);
                open.push((g.sit(tx, Arc::new(Notify::new()), Some(name.to_string()), None).await, rx));
            }
            Ears { redis: g.redis.clone(), names: names.iter().map(|n| n.to_string()).collect(), open, asked: 0, _stop: stop }
        }

        pub(crate) async fn heard(&mut self, kind: &str) -> Vec<Vec<Value>> {
            self.heard_of(&[kind]).await
        }

        pub(crate) async fn heard_all(&mut self, kinds: &[&str]) -> Vec<Vec<(String, i64)>> {
            let named = |f: &Value| (f["type"].as_str().unwrap().to_owned(), f["id"].as_i64().unwrap());
            self.heard_of(kinds).await.iter().map(|frames| frames.iter().map(named).collect()).collect()
        }

        async fn heard_of(&mut self, kinds: &[&str]) -> Vec<Vec<Value>> {
            self.asked -= 1;
            for name in self.names.iter().collect::<HashSet<_>>() {
                presence::publish_notify_read(&mut self.redis, name, self.asked).await;
            }
            let mut heard = Vec::new();
            for (_, rx) in &mut self.open {
                let mut frames = Vec::new();
                loop {
                    let frame = tokio::time::timeout(Duration::from_secs(20), rx.recv()).await.expect("the end of the step").expect("an open socket");
                    let frame: Value = serde_json::from_str(&frame).unwrap();
                    if frame["type"] == "notify_read" && frame["id"] == self.asked {
                        break;
                    }
                    if kinds.iter().any(|kind| frame["type"] == *kind) {
                        frames.push(frame);
                    }
                }
                heard.push(frames);
            }
            heard
        }
    }

    #[tokio::test]
    #[ignore]
    async fn rows_gone_together_are_told_to_their_owners_alone() {
        let (_db, g, _stop) = on_one_connection().await;
        let names = ["a", "b", "c"].map(|who| format!("evr{}-{who}", std::process::id()));
        let mut open = Vec::new();
        for name in &names {
            let (tx, rx) = mpsc::channel(OUT_QUEUE);
            open.push((g.sit(tx, Arc::new(Notify::new()), Some(name.clone()), None).await, rx));
        }
        let to = serde_json::json!({ &names[0]: [4, 7], &names[1]: [5] }).to_string();
        let mut entry = StreamId { id: "5-0".into(), ..StreamId::default() };
        for (k, v) in [("type", "notify_removed"), ("name", ""), ("to", to.as_str())] {
            entry.map.insert(k.into(), redis::Value::BulkString(v.as_bytes().to_vec()));
        }
        g.deliver(entry).await;
        let heard: Vec<Vec<(String, i64)>> = open
            .iter_mut()
            .map(|(_, rx)| {
                std::iter::from_fn(|| rx.try_recv().ok())
                    .map(|frame| serde_json::from_str::<Value>(&frame).unwrap())
                    .filter(|frame| frame["type"] == "notify_removed")
                    .map(|frame| (frame["name"].as_str().unwrap().to_owned(), frame["id"].as_i64().unwrap()))
                    .collect()
            })
            .collect();
        assert_eq!(heard, [vec![(names[0].clone(), 4), (names[0].clone(), 7)], vec![(names[1].clone(), 5)], vec![]]);
    }

    #[tokio::test]
    #[ignore]
    async fn a_row_that_falls_back_is_told_with_its_new_words_and_not_as_gone() {
        let (_db, g, _stop) = on_one_connection().await;
        let names = ["a", "b"].map(|who| format!("evb{}-{who}", std::process::id()));
        let mut open = Vec::new();
        for name in &names {
            let (tx, rx) = mpsc::channel(OUT_QUEUE);
            open.push((g.sit(tx, Arc::new(Notify::new()), Some(name.clone()), None).await, rx));
        }
        let row = serde_json::json!({ "kind": "chat", "text": "older" });
        let to = serde_json::json!({ &names[0]: [4, 7], &names[1]: [5] }).to_string();
        let back = serde_json::json!([{ "to": { &names[0]: 7 }, "row": row }]).to_string();
        let mut entry = StreamId { id: "5-0".into(), ..StreamId::default() };
        for (k, v) in [("type", "notify_removed"), ("name", ""), ("to", to.as_str()), ("back", back.as_str())] {
            entry.map.insert(k.into(), redis::Value::BulkString(v.as_bytes().to_vec()));
        }
        g.deliver(entry).await;
        let heard: Vec<Vec<Value>> = open
            .iter_mut()
            .map(|(_, rx)| {
                std::iter::from_fn(|| rx.try_recv().ok())
                    .map(|frame| serde_json::from_str::<Value>(&frame).unwrap())
                    .filter(|frame| frame["type"].as_str().is_some_and(|kind| kind.starts_with("notif")))
                    .collect()
            })
            .collect();
        assert_eq!(
            heard,
            [
                vec![serde_json::json!({ "type": "notify_back", "name": names[0], "id": 7, "row": row }), serde_json::json!({ "type": "notify_removed", "name": names[0], "id": 4 })],
                vec![serde_json::json!({ "type": "notify_removed", "name": names[1], "id": 5 })],
            ]
        );
    }

    #[tokio::test]
    #[ignore]
    async fn a_notice_says_whose_it_is() {
        let (_db, g, _stop) = on_one_connection().await;
        let people = [("a", 1), ("b", 2)].map(|(who, id)| (format!("evn{}-{who}", std::process::id()), Uuid::from_u128(id)));
        let mut open = Vec::new();
        for (name, account) in &people {
            let (tx, rx) = mpsc::channel(OUT_QUEUE);
            open.push((g.sit(tx, Arc::new(Notify::new()), Some(name.clone()), Some(*account)).await, rx));
        }
        let to = json!({ &people[0].0: 4, &people[1].0: 5 }).to_string();
        let mut entry = StreamId { id: "5-0".into(), ..StreamId::default() };
        for (k, v) in [("type", "notify"), ("name", "cat"), ("kind", "dm"), ("to", to.as_str()), ("text", "hi")] {
            entry.map.insert(k.into(), redis::Value::BulkString(v.as_bytes().to_vec()));
        }
        g.deliver(entry).await;
        let heard: Vec<Vec<Value>> = open
            .iter_mut()
            .map(|(_, rx)| {
                std::iter::from_fn(|| rx.try_recv().ok())
                    .map(|frame| serde_json::from_str::<Value>(&frame).unwrap())
                    .filter(|frame| frame["type"] == "notification")
                    .map(|frame| json!([frame["to"], frame["to_id"], frame["id"], frame["name"], frame["text"]]))
                    .collect()
            })
            .collect();
        let [(ann, ann_id), (bob, bob_id)] = &people;
        assert_eq!(heard, [vec![json!([ann, ann_id, 4, "cat", "hi"])], vec![json!([bob, bob_id, 5, "cat", "hi"])]]);
    }

    #[tokio::test]
    #[ignore]
    async fn a_change_of_friends_or_requests_is_told_to_its_login_alone() {
        let (_db, g, _stop) = on_one_connection().await;
        let people = [("a", Some(1)), ("b", Some(2)), ("c", None)].map(|(who, id)| (format!("evf{}-{who}", std::process::id()), id.map(Uuid::from_u128)));
        let mut open = Vec::new();
        for (name, account) in [&people[0], &people[0], &people[1], &people[2]] {
            let (tx, rx) = mpsc::channel(OUT_QUEUE);
            open.push((g.sit(tx, Arc::new(Notify::new()), Some(name.clone()), *account).await, rx));
        }
        let (tx, rx) = mpsc::channel(OUT_QUEUE);
        open.push((g.sit(tx, Arc::new(Notify::new()), None, None).await, rx));
        for (fact, by) in [("follows_changed", Some("7")), ("asks_changed", None)] {
            for (name, page) in [(&people[0].0, by), (&people[2].0, None)] {
                let mut entry = StreamId { id: "5-0".into(), ..StreamId::default() };
                for (k, v) in [("type", fact), ("name", name.as_str())].into_iter().chain(page.map(|page| ("by", page))) {
                    entry.map.insert(k.into(), redis::Value::BulkString(v.as_bytes().to_vec()));
                }
                g.deliver(entry).await;
            }
            let heard: Vec<Vec<Value>> = open
                .iter_mut()
                .map(|(_, rx)| std::iter::from_fn(|| rx.try_recv().ok()).map(|frame| serde_json::from_str::<Value>(&frame).unwrap()).filter(|frame| frame["type"] == fact).collect())
                .collect();
            let mut ann = json!({ "type": fact, "to": people[0].0, "to_id": people[0].1 });
            if by.is_some() {
                ann["by"] = json!(7);
            }
            let cat = json!({ "type": fact, "to": people[2].0 });
            assert_eq!(heard, [vec![ann.clone()], vec![ann], vec![], vec![cat], vec![]]);
        }
    }

    #[tokio::test]
    #[ignore]
    async fn a_change_about_a_person_reaches_each_of_their_pages_once() {
        let (db, g, _stop) = on_one_connection().await;
        let run = std::process::id();
        let group = format!("evw-{run}");
        sqlx::query("INSERT INTO groups (name, badge, color, public) VALUES ($1, 'EVW', '#5865f2', true)").bind(&group).execute(&db).await.unwrap();
        let (ann, bob) = (format!("evw{run}-ann"), format!("evw{run}-bob"));
        let topic = format!("{GROUP_TOPIC}{group}");
        let mut open = Vec::new();
        for (name, watches) in [(&ann, true), (&ann, false), (&bob, true), (&bob, false)] {
            let (tx, rx) = mpsc::channel(OUT_QUEUE);
            let seat = g.sit(tx, Arc::new(Notify::new()), Some(name.clone()), None).await;
            if watches {
                g.subscribe(&seat, &topic).await;
            }
            open.push((seat, rx));
        }
        let mut told = Vec::new();
        for (what, data) in [("banned", json!({ "who": ann, "reason": "spam", "members": 7 })), ("channel_renamed", json!({ "channel": "a", "name": "b", "uid": "u" }))] {
            let mut entry = StreamId { id: "5-0".into(), ..StreamId::default() };
            for (k, v) in [("type", "group"), ("name", group.as_str()), ("what", what), ("data", data.to_string().as_str()), ("to", json!([ann]).to_string().as_str())] {
                entry.map.insert(k.into(), redis::Value::BulkString(v.as_bytes().to_vec()));
            }
            g.deliver(entry).await;
            let heard: Vec<Vec<Value>> = open
                .iter_mut()
                .map(|(_, rx)| std::iter::from_fn(|| rx.try_recv().ok()).map(|frame| serde_json::from_str::<Value>(&frame).unwrap()).filter(|frame| frame["type"] == "group").collect())
                .collect();
            told.push(heard);
        }
        sqlx::query("DELETE FROM groups WHERE name = $1").bind(&group).execute(&db).await.unwrap();
        let whole = json!({ "type": "group", "group": group, "what": "banned", "who": ann, "reason": "spam", "members": 7 });
        let short = json!({ "type": "group", "group": group, "what": "banned", "who": ann });
        assert_eq!(told[0], [vec![whole.clone()], vec![short], vec![whole], vec![]]);
        let renamed = json!({ "type": "group", "group": group, "what": "channel_renamed", "channel": "a", "name": "b", "uid": "u" });
        assert_eq!(told[1], [vec![renamed.clone()], vec![renamed.clone()], vec![renamed], vec![]]);
    }

    #[tokio::test]
    #[ignore]
    async fn group_watchers_come_back_after_the_database_fails_once() {
        let (db, g, _stop) = on_one_connection().await;
        let group = format!("evg-{}", std::process::id());
        sqlx::query("INSERT INTO groups (name, badge, color, public) VALUES ($1, 'EVG', '#5865f2', true)").bind(&group).execute(&db).await.unwrap();
        let topic = format!("{GROUP_TOPIC}{group}");
        let (tx, _rx) = mpsc::channel(OUT_QUEUE);
        let seat = g.sit(tx, Arc::new(Notify::new()), None, None).await;
        g.subscribe(&seat, &topic).await;
        let before = g.admitted(&seat, &topic);
        let held = g.db.acquire().await.unwrap();
        g.regate(&group, None).await;
        let during = g.admitted(&seat, &topic);
        drop(held);
        let mut after = false;
        for _ in 0..100 {
            tokio::time::sleep(Duration::from_millis(100)).await;
            after = g.admitted(&seat, &topic);
            if after {
                break;
            }
        }
        sqlx::query("DELETE FROM groups WHERE name = $1").bind(&group).execute(&db).await.unwrap();
        assert_eq!((before, during, after), (true, false, true));
        assert!(g.ungated().is_empty());
    }
}
