use std::collections::{HashMap, HashSet};
use std::net::SocketAddr;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use axum::extract::ws::{CloseFrame, Message, Utf8Bytes, WebSocket, WebSocketUpgrade};
use axum::extract::{FromRef, Path, State};
use axum::http::HeaderMap;
use axum::response::Response;
use axum::routing::get;
use axum::Json;
use axum::Router;
use crate::timings::Redis;
use redis::streams::{StreamId, StreamMaxlen, StreamRangeReply, StreamReadOptions, StreamReadReply};
use redis::AsyncCommands;
use serde::{Deserialize, Serialize};
use sqlx::PgPool;
use tokio::sync::{broadcast, mpsc, watch};

use uuid::Uuid;

use crate::auth::{client_ip, session_hash, whoami};
use crate::chat_access::Pass;
use crate::chat_images::Sizes;
use crate::groups::{badges_of, Badge};
use crate::events::Frame;
use crate::history;
use crate::rt::RtOut;
use crate::reactions::{self, Reaction};
use crate::send_once::{self, Saved};
use crate::set_aside::{hold, key_sql, Held};
use crate::socket::{close_for_login, first_text, frame_of, id_parts, locked, ping, send, send_frame, Beat, Heartbeat, IpSlot, IpSlots, DRAIN_LIMIT, MAX_FRAME_BYTES, READ_BLOCK_MS, SEND_TIMEOUT};

pub(crate) const HISTORY_LINES: usize = 200;
pub(crate) const KEEP_LINES: usize = 500;
pub(crate) const MAX_TEXT_CHARS: usize = 1500;
pub(crate) const ROOM_TTL_SECS: i64 = 7 * 24 * 3600;
const LOGIN_TIER: Tier = Tier { burst: 3.0, window: Duration::from_secs(10) };
const REACT_TIER: Tier = Tier { burst: 10.0, window: Duration::from_secs(10) };
const SWEEP_EVERY: Duration = Duration::from_secs(60);
pub(crate) const SLOW_DOWN: &str = "slow down";
pub(crate) const MAX_SOCKETS_PER_IP: usize = 8;
const MAX_CHAT_SOCKETS_PER_IP: usize = 32;
const EVERY_CHANNEL: &str = "*";
const NO_SUCH_CHANNEL: &str = crate::rt::NO_SUCH_CHANNEL;
pub(crate) const FILL_LIMIT: usize = 100;

#[derive(Clone)]
pub(crate) struct ChatState {
    pub(crate) db: PgPool,
    pub(crate) redis: Redis,
    client: redis::Client,
    rooms: Rooms,
    sockets: IpSlots,
    pub(crate) rt_sockets: IpSlots,
    pub(crate) gateway: crate::events::Gateway,
    pub(crate) newest: crate::newest::Reads,
    pub(crate) limiter: Arc<Limiter>,
    pub(crate) reacts: Arc<Limiter>,
    pub(crate) shutdown: watch::Receiver<bool>,
    pub(crate) persist: bool,
    admins: Vec<Uuid>,
}

impl ChatState {
    pub(crate) fn is_admin(&self, who: Option<&Who>) -> bool {
        who.is_some_and(|w| self.is_admin_id(w.user_id))
    }

    pub(crate) fn is_admin_id(&self, id: Uuid) -> bool {
        self.admins.contains(&id)
    }

    pub(crate) fn saves(&self) -> bool {
        self.persist && !crate::slots::is_preview()
    }

    pub(crate) fn channel_count(&self, channel: &str) -> usize {
        self.rooms.count(channel)
    }
}

impl FromRef<ChatState> for PgPool {
    fn from_ref(s: &ChatState) -> PgPool {
        s.db.clone()
    }
}

#[derive(Clone)]
pub(crate) struct Rooms(Arc<RoomsInner>);

struct RoomsInner {
    rooms: std::sync::Mutex<HashMap<String, Room>>,
    dirty: std::sync::Mutex<HashSet<String>>,
    nudge: tokio::sync::Notify,
    me: Arc<str>,
}

impl Default for Rooms {
    fn default() -> Self {
        Rooms::new(crate::channel_count::instance())
    }
}

struct Room {
    tx: broadcast::Sender<Event>,
    subs: HashMap<u64, Sub>,
    others: usize,
    heard: bool,
}

struct Sub {
    ip: Arc<str>,
    peek: bool,
}

static NEXT_SUB: AtomicU64 = AtomicU64::new(1);

pub(crate) struct Lease {
    rooms: Rooms,
    name: Arc<str>,
    id: u64,
}

impl Lease {
    pub(crate) fn set_peek(&self, peek: bool) {
        self.rooms.mark(&self.name, self.id, peek);
    }
}

impl Drop for Lease {
    fn drop(&mut self) {
        self.rooms.release(&self.name, self.id);
    }
}

pub(crate) struct Joined {
    pub(crate) rx: broadcast::Receiver<Event>,
    pub(crate) lease: Lease,
}

impl Room {
    fn local(&self) -> usize {
        self.subs.values().filter(|sub| !sub.peek).count()
    }

    fn count(&self) -> usize {
        self.others + self.local()
    }

    fn from_ip(&self, ip: &str) -> usize {
        self.subs.values().filter(|sub| sub.ip.as_ref() == ip).count()
    }
}

impl Rooms {
    pub(crate) fn new(me: String) -> Rooms {
        Rooms(Arc::new(RoomsInner {
            rooms: std::sync::Mutex::new(HashMap::new()),
            dirty: std::sync::Mutex::new(HashSet::new()),
            nudge: tokio::sync::Notify::new(),
            me: me.into(),
        }))
    }

    pub(crate) fn is_empty(&self) -> bool {
        locked(&self.0.rooms).is_empty()
    }

    fn has(&self, name: &str) -> bool {
        locked(&self.0.rooms).contains_key(name)
    }

    #[cfg(test)]
    pub(crate) fn local(&self, name: &str) -> usize {
        locked(&self.0.rooms).get(name).map_or(0, Room::local)
    }

    pub(crate) fn count(&self, name: &str) -> usize {
        locked(&self.0.rooms).get(name).map_or(0, Room::count)
    }

    #[cfg(test)]
    fn enter(&self, name: &str, ip: &str, open: impl FnOnce(broadcast::Sender<Event>)) -> Option<Joined> {
        self.enter_as(name, ip, false, open)
    }

    fn enter_as(&self, name: &str, ip: &str, peek: bool, open: impl FnOnce(broadcast::Sender<Event>)) -> Option<Joined> {
        let mut rooms = locked(&self.0.rooms);
        let fresh = !rooms.contains_key(name);
        let room = rooms.entry(name.to_owned()).or_insert_with(|| Room { tx: broadcast::channel(256).0, subs: HashMap::new(), others: 0, heard: false });
        if room.from_ip(ip) >= MAX_SOCKETS_PER_IP {
            return None;
        }
        let id = NEXT_SUB.fetch_add(1, Ordering::Relaxed);
        room.subs.insert(id, Sub { ip: ip.into(), peek });
        let rx = room.tx.subscribe();
        if fresh {
            open(room.tx.clone());
        }
        let _ = room.tx.send(Event::count(room.count()));
        drop(rooms);
        self.touch(name);
        Some(Joined { rx, lease: Lease { rooms: self.clone(), name: name.into(), id } })
    }

    #[cfg(test)]
    pub(crate) fn enter_for_test(&self, name: &str, ip: &str) -> Joined {
        self.enter(name, ip, |_| {}).expect("room for one more")
    }

    #[cfg(test)]
    pub(crate) fn peek_for_test(&self, name: &str, ip: &str) -> Option<Joined> {
        self.enter_as(name, ip, true, |_| {})
    }

    fn mark(&self, name: &str, id: u64, peek: bool) {
        let mut rooms = locked(&self.0.rooms);
        let Some(room) = rooms.get_mut(name) else { return };
        let Some(sub) = room.subs.get_mut(&id) else { return };
        if sub.peek == peek {
            return;
        }
        sub.peek = peek;
        let _ = room.tx.send(Event::count(room.count()));
        drop(rooms);
        self.touch(name);
    }

    fn release(&self, name: &str, id: u64) {
        let mut rooms = locked(&self.0.rooms);
        let Some(room) = rooms.get_mut(name) else { return };
        if room.subs.remove(&id).is_none() {
            return;
        }
        if room.subs.is_empty() {
            rooms.remove(name);
        } else {
            let _ = room.tx.send(Event::count(room.count()));
        }
        drop(rooms);
        self.touch(name);
    }

    fn heard(&self, name: &str, said: &str) {
        let others = crate::channel_count::others(said, &self.0.me);
        let mut rooms = locked(&self.0.rooms);
        let Some(room) = rooms.get_mut(name) else { return };
        room.heard = true;
        if room.others == others {
            return;
        }
        room.others = others;
        let _ = room.tx.send(Event::count(room.count()));
    }

    fn touch(&self, name: &str) {
        locked(&self.0.dirty).insert(name.to_owned());
        self.0.nudge.notify_one();
    }

    pub(crate) async fn publish(&self, redis: &Redis, every: bool) {
        let mut names: Vec<String> = std::mem::take(&mut *locked(&self.0.dirty)).into_iter().collect();
        if every {
            names.extend(locked(&self.0.rooms).keys().filter(|name| !names.contains(name)).cloned().collect::<Vec<_>>());
        }
        for name in names {
            let (count, force) = locked(&self.0.rooms).get(&name).map_or((0, false), |room| (room.local(), !room.heard));
            if let Err(e) = crate::channel_count::publish(redis, &name, &react_key(&name), &self.0.me, count, force, (KEEP_REACTS, ROOM_TTL_SECS)).await {
                log::warn!("{name}: cannot share the channel count: {e}");
                locked(&self.0.dirty).insert(name);
            }
        }
    }

    pub(crate) async fn keep_counts(self, redis: Redis) {
        let mut every = tokio::time::interval(crate::channel_count::REFRESH);
        every.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        loop {
            let all = tokio::select! {
                _ = self.0.nudge.notified() => {
                    tokio::time::sleep(crate::channel_count::SETTLE).await;
                    false
                }
                _ = every.tick() => true,
            };
            self.publish(&redis, all).await;
        }
    }
}

#[derive(Clone)]
pub(crate) enum Event {
    Line(Arc<Line>, Utf8Bytes, Frame),
    Count(usize, Utf8Bytes),
    React(Arc<React>, Utf8Bytes, Frame),
    Delete(Arc<str>, Utf8Bytes, Frame),
    Embed(Arc<EmbedUpdate>, Utf8Bytes, Frame),
}

impl Event {
    pub(crate) fn line(line: Line, topic: &str) -> Self {
        let chat = frame_of(&Out::Message(&line));
        let rt = frame_of(&RtOut::Message { topic, line: &line });
        Event::Line(Arc::new(line), chat, rt)
    }

    pub(crate) fn count(count: usize) -> Self {
        Event::Count(count, frame_of(&Out::Count { count }))
    }

    pub(crate) fn react(react: React, topic: &str) -> Self {
        let chat = frame_of(&Out::React(&react));
        let rt = frame_of(&RtOut::React { topic, react: &react });
        Event::React(Arc::new(react), chat, rt)
    }

    pub(crate) fn delete(id: &str, topic: &str) -> Self {
        Event::Delete(id.into(), frame_of(&Out::Delete { id }), frame_of(&RtOut::Delete { topic, id }))
    }

    pub(crate) fn embed(update: EmbedUpdate, topic: &str) -> Self {
        let chat = frame_of(&Out::Embed(&update));
        let rt = frame_of(&RtOut::Embed { topic, update: &update });
        Event::Embed(Arc::new(update), chat, rt)
    }
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub(crate) struct EmbedUpdate {
    pub(crate) id: String,
    pub(crate) embed: Option<crate::unfurl::Embed>,
}

#[derive(Serialize, Deserialize, Clone)]
pub(crate) struct Line {
    pub(crate) id: String,
    pub(crate) from: String,
    pub(crate) text: String,
    pub(crate) verified: bool,
    pub(crate) groups: Vec<Badge>,
    pub(crate) avatar: Option<i64>,
    pub(crate) oauth_verified: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) has_page: Option<bool>,
    #[serde(skip)]
    pub(crate) user_id: Option<Uuid>,
    pub(crate) at: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) image: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub(crate) images: Vec<String>,
    #[serde(default, skip_serializing_if = "Sizes::is_empty")]
    pub(crate) sizes: Sizes,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) video: Option<Video>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) audio: Option<Audio>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) reply: Option<Reply>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub(crate) mentions: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub(crate) reactions: Vec<Reaction>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) embed: Option<crate::unfurl::Embed>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub(crate) struct React {
    pub(crate) id: String,
    pub(crate) emoji: String,
    pub(crate) who: String,
    pub(crate) on: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
pub(crate) struct Video {
    pub(crate) id: String,
    pub(crate) poster: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) duration_ms: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) width: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) height: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) bytes: Option<u64>,
}

fn known<T: std::str::FromStr + PartialEq + Default>(raw: Option<&str>) -> Option<T> {
    raw?.trim().parse::<T>().ok().filter(|n| *n != T::default())
}

impl Video {
    pub(crate) fn parse(raw: Option<&str>) -> Option<Video> {
        let mut parts = raw?.split(',');
        let id = Uuid::parse_str(parts.next()?.trim()).ok()?;
        let poster = Uuid::parse_str(parts.next()?.trim()).ok()?;
        Some(Video {
            id: id.to_string(),
            poster: poster.to_string(),
            duration_ms: known(parts.next()),
            width: known(parts.next()),
            height: known(parts.next()),
            bytes: known(parts.next()),
        })
    }

    pub(crate) fn stored(&self) -> String {
        if self.duration_ms.is_none() && self.width.is_none() && self.height.is_none() && self.bytes.is_none() {
            return format!("{},{}", self.id, self.poster);
        }
        format!(
            "{},{},{},{},{},{}",
            self.id,
            self.poster,
            self.duration_ms.unwrap_or(0),
            self.width.unwrap_or(0),
            self.height.unwrap_or(0),
            self.bytes.unwrap_or(0)
        )
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub(crate) struct Audio {
    pub(crate) id: String,
    pub(crate) duration_ms: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) peaks: Option<Peaks>,
}

impl Audio {
    pub(crate) fn parse(raw: Option<&str>) -> Option<Audio> {
        let mut parts = raw?.split(',');
        let id = Uuid::parse_str(parts.next()?.trim()).ok()?;
        let duration_ms = parts.next()?.trim().parse::<u64>().ok()?;
        let peaks = parts.next().and_then(Peaks::parse);
        Some(Audio { id: id.to_string(), duration_ms, peaks })
    }

    pub(crate) fn stored(&self) -> String {
        match &self.peaks {
            Some(peaks) => format!("{},{},{}", self.id, self.duration_ms, peaks.stored()),
            None => format!("{},{}", self.id, self.duration_ms),
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Peaks(Vec<u8>);

impl Peaks {
    pub(crate) const MAX: usize = 64;
    const TOP: u8 = 100;

    pub(crate) fn of(levels: &[f64]) -> Option<Peaks> {
        if levels.is_empty() || levels.len() > Self::MAX {
            return None;
        }
        levels
            .iter()
            .map(|&v| (v.is_finite() && (0.0..=1.0).contains(&v)).then(|| (v * f64::from(Self::TOP)).round() as u8))
            .collect::<Option<Vec<u8>>>()
            .map(Peaks)
    }

    pub(crate) fn of_kept(kept: &[i16]) -> Option<Peaks> {
        if kept.is_empty() || kept.len() > Self::MAX {
            return None;
        }
        kept.iter().map(|&v| u8::try_from(v).ok().filter(|&v| v <= Self::TOP)).collect::<Option<Vec<u8>>>().map(Peaks)
    }

    pub(crate) fn kept(&self) -> Vec<i16> {
        self.0.iter().map(|&v| i16::from(v)).collect()
    }

    fn parse(raw: &str) -> Option<Peaks> {
        let raw = raw.trim();
        if raw.is_empty() || raw.len() % 2 != 0 || raw.len() > Self::MAX * 2 || !raw.is_ascii() {
            return None;
        }
        (0..raw.len())
            .step_by(2)
            .map(|i| u8::from_str_radix(&raw[i..i + 2], 16).ok().filter(|&v| v <= Self::TOP))
            .collect::<Option<Vec<u8>>>()
            .map(Peaks)
    }

    fn stored(&self) -> String {
        self.0.iter().map(|v| format!("{v:02x}")).collect()
    }
}

impl Serialize for Peaks {
    fn serialize<S: serde::Serializer>(&self, out: S) -> Result<S::Ok, S::Error> {
        out.collect_seq(self.0.iter().map(|&v| f64::from(v) / f64::from(Self::TOP)))
    }
}

impl<'de> Deserialize<'de> for Peaks {
    fn deserialize<D: serde::Deserializer<'de>>(input: D) -> Result<Peaks, D::Error> {
        let levels = Vec::<f64>::deserialize(input)?;
        Peaks::of(&levels).ok_or_else(|| serde::de::Error::custom("bad peaks"))
    }
}

const REPLY_QUOTE_CHARS: usize = 120;
pub(crate) const NO_SUCH_LINE: &str = "no such line";

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(untagged)]
pub(crate) enum Reply {
    Said(Quote),
    Gone { id: String, gone: bool },
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub(crate) struct Quote {
    pub(crate) id: String,
    pub(crate) from: String,
    pub(crate) text: String,
    #[serde(default)]
    pub(crate) verified: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) avatar: Option<i64>,
    #[serde(default)]
    pub(crate) images: usize,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub(crate) video: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub(crate) audio: bool,
}

impl Reply {
    pub(crate) fn of(line: &Line) -> Reply {
        Reply::Said(Quote {
            id: line.id.clone(),
            from: line.from.clone(),
            text: line.text.chars().take(REPLY_QUOTE_CHARS).collect(),
            verified: line.verified,
            avatar: line.avatar,
            images: line.images.len(),
            video: line.video.is_some(),
            audio: line.audio.is_some(),
        })
    }

    pub(crate) fn gone(id: &str) -> Reply {
        Reply::Gone { id: id.to_owned(), gone: true }
    }

    pub(crate) fn id(&self) -> &str {
        match self {
            Reply::Said(quote) => &quote.id,
            Reply::Gone { id, .. } => id,
        }
    }
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "lowercase")]
enum In {
    Hello(Hello),
    Say {
        text: String,
        #[serde(default)]
        image: Option<String>,
        #[serde(default)]
        images: Vec<String>,
        #[serde(default)]
        video: Option<String>,
        #[serde(default)]
        audio: Option<String>,
        #[serde(default)]
        channel: Option<String>,
        #[serde(default)]
        reply: Option<String>,
    },
    Join { channel: String },
    Since { since: HashMap<String, String> },
    React {
        id: String,
        emoji: String,
        on: bool,
        #[serde(default)]
        channel: Option<String>,
    },
}

#[derive(Deserialize, Default, Clone)]
pub(crate) struct Hello {
    #[serde(default)]
    pub(crate) since: Option<String>,
}

#[derive(Serialize)]
#[serde(tag = "type", rename_all = "lowercase")]
enum Out<'a> {
    Ready {
        #[serde(skip_serializing_if = "std::ops::Not::not")]
        reader: bool,
    },
    Message(&'a Line),
    Count { count: usize },
    #[serde(rename = "message")]
    ChannelMessage {
        channel: &'a str,
        #[serde(flatten)]
        line: &'a Line,
    },
    #[serde(rename = "count")]
    ChannelCount { channel: &'a str, count: usize },
    Error { error: &'a str },
    #[serde(rename = "error")]
    Slow { error: &'a str, wait: u64 },
    #[serde(rename = "error")]
    Coded { error: &'a str, code: &'a str },
    React(&'a React),
    Delete { id: &'a str },
    #[serde(rename = "delete")]
    ChannelDelete { channel: &'a str, id: &'a str },
    Embed(&'a EmbedUpdate),
    #[serde(rename = "embed")]
    ChannelEmbed {
        channel: &'a str,
        #[serde(flatten)]
        update: &'a EmbedUpdate,
    },
    #[serde(rename = "react")]
    ChannelReact {
        channel: &'a str,
        #[serde(flatten)]
        react: &'a React,
    },
    #[serde(rename = "error")]
    ReactRefused {
        error: &'a str,
        react: &'a str,
        #[serde(skip_serializing_if = "Option::is_none")]
        wait: Option<u64>,
    },
}

pub(crate) const VPN_GROUP_ROUTE: &str = "group chat";
const VPN_FRAME: Out<'static> = Out::Coded { error: crate::vpn::WORDS, code: crate::vpn::CODE };

fn slow(wait: Duration) -> Out<'static> {
    Out::Slow { error: SLOW_DOWN, wait: (wait.as_secs_f64() * 1000.0).ceil() as u64 }
}

pub async fn run(db: PgPool, redis_url: &str, port: u16) -> anyhow::Result<()> {
    let client = redis::Client::open(redis_url)?;
    let redis = crate::connect_redis(redis_url).await;
    let (stop, shutdown) = watch::channel(false);
    let persist = history::enabled();
    let admin_names: Vec<String> = std::env::var("ADMIN_NAMES")
        .unwrap_or_default()
        .split(',')
        .map(|n| n.trim().to_lowercase())
        .filter(|n| crate::valid_name(n))
        .collect();
    let admins: Vec<Uuid> = crate::debug::admins_with_accounts(&db, admin_names).await?.into_iter().map(|a| a.id).collect();
    let limits = crate::ratelimit::ByIp { redis: redis.clone(), rule: crate::ratelimit::chat_rule };
    let gateway = crate::events::Gateway::new(db.clone(), redis.clone(), client.clone(), shutdown.clone(), admins.clone());
    let sockets = gateway.registry();
    let limiter = Limiter::new().sharing(redis.clone());
    let reacts = Limiter::for_reactions().sharing(redis.clone());
    let state = ChatState {
        db,
        redis,
        client,
        rooms: Rooms::default(),
        sockets: IpSlots::new(MAX_CHAT_SOCKETS_PER_IP),
        rt_sockets: IpSlots::new(crate::rt::MAX_SOCKETS_PER_IP),
        gateway,
        newest: crate::newest::Reads::default(),
        limiter: Arc::new(limiter),
        reacts: Arc::new(reacts),
        shutdown,
        persist,
        admins,
    };
    log::info!("chat lines: saved {}, saved ones read {}", state.saves(), state.persist);
    if state.saves() {
        tokio::spawn(crate::saved_lines::keep_copying(state.db.clone(), state.redis.clone(), state.shutdown.clone()));
    }
    let rooms = state.rooms.clone();
    let counts = state.redis.clone();
    tokio::spawn(rooms.clone().keep_counts(counts.clone()));
    crate::vpn::start(state.db.clone(), redis_url);
    let router = router(state, limits);

    let addr: SocketAddr = crate::listen_on(port);
    log::info!("chat on {addr}");
    crate::timings::serve();
    let listener = tokio::net::TcpListener::bind(addr).await?;
    axum::serve(listener, router)
        .with_graceful_shutdown(async move {
            crate::drain_on_signal().await;
            let _ = stop.send(true);
        })
        .await?;
    let deadline = Instant::now() + DRAIN_LIMIT;
    while !(rooms.is_empty() && sockets.is_empty() && pending_inserts() == 0) && Instant::now() < deadline {
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    if pending_inserts() > 0 {
        log::warn!("{} chat line(s) not saved yet at exit; the next start copies them from redis", pending_inserts());
    }
    rooms.publish(&counts, true).await;
    Ok(())
}

static PENDING_INSERTS: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);

pub(crate) fn pending_inserts() -> usize {
    PENDING_INSERTS.load(std::sync::atomic::Ordering::Relaxed)
}

pub(crate) struct PendingInsert;

impl PendingInsert {
    pub(crate) fn hold() -> Self {
        PENDING_INSERTS.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        PendingInsert
    }
}

impl Drop for PendingInsert {
    fn drop(&mut self) {
        PENDING_INSERTS.fetch_sub(1, std::sync::atomic::Ordering::Relaxed);
    }
}

fn router(state: ChatState, limits: crate::ratelimit::ByIp) -> Router {
    Router::new()
        .route("/health", get(|State(s): State<ChatState>| crate::ready_health(s.redis.clone())))
        .route("/online", get(|State(s): State<ChatState>| async move { Json(s.gateway.online()) }))
        .route("/chat/{server}/{channel}", get(ws_channel))
        .merge(crate::rt::routes())
        .merge(history::routes())
        .route_layer(axum::middleware::from_fn_with_state(limits, crate::ratelimit::by_ip))
        .layer(axum::middleware::map_response(crate::media::no_store_by_default))
        .layer(axum::middleware::map_response(crate::machine::served_by))
        .layer(axum::middleware::from_fn(crate::timings::http))
        .with_state(state)
}

pub(crate) fn socket_slot(slots: &IpSlots, headers: &HeaderMap) -> Result<Option<IpSlot>, Response> {
    match crate::ratelimit::forwarded_ip(headers) {
        Some(ip) => match slots.take(ip) {
            Some(slot) => Ok(Some(slot)),
            None => Err(crate::ratelimit::too_many(30, "too many sockets from here")),
        },
        None => Ok(None),
    }
}

async fn ws_channel(State(s): State<ChatState>, Path((server, channel)): Path<(String, String)>, headers: HeaderMap, upgrade: WebSocketUpgrade) -> Response {
    let slot = match socket_slot(&s.sockets, &headers) {
        Ok(slot) => slot,
        Err(refused) => return refused,
    };
    let upgrade = upgrade.max_message_size(MAX_FRAME_BYTES).max_frame_size(MAX_FRAME_BYTES).read_buffer_size(4 * 1024);
    let ip = client_ip(&headers);
    if channel == EVERY_CHANNEL {
        return match server_of(&s.db, &server).await {
            Ok(server) => upgrade.on_upgrade(move |socket| crate::timings::session("ws", "/chat/{server}/{channel}", async move {
                let _slot = slot;
                handle_server(s, server, ip, headers, socket).await
            })),
            Err(err) => refuse(upgrade, err),
        };
    }
    match crate::groups::channel_room(&s.db, &server, &channel).await {
        Ok((server, room)) => upgrade.on_upgrade(move |socket| crate::timings::session("ws", "/chat/{server}/{channel}", async move {
            let _slot = slot;
            handle(s, room, server, ip, headers, socket).await
        })),
        Err(err) => refuse(upgrade, err),
    }
}

fn refuse(upgrade: WebSocketUpgrade, err: crate::ApiError) -> Response {
    let message = err.message().to_owned();
    upgrade.on_upgrade(move |mut socket| async move {
        let _ = send(&mut socket, &Out::Error { error: &message }).await;
    })
}

pub(crate) async fn server_of(db: &PgPool, raw: &str) -> Result<String, crate::ApiError> {
    let (server, _) = crate::groups::channel_names(raw, "general")?;
    let exists: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM groups WHERE name = $1)").bind(&server).fetch_one(db).await?;
    if !exists {
        return Err(crate::ApiError::new(axum::http::StatusCode::NOT_FOUND, "not a server"));
    }
    Ok(server)
}

#[derive(Clone)]
pub(crate) struct Who {
    pub(crate) from: String,
    groups: Vec<Badge>,
    pub(crate) user_id: Uuid,
}

pub(crate) enum Unknown {
    Busy,
    Reader,
}

pub(crate) const LOG_IN: &str = "log in to talk";

async fn identify(s: &ChatState, room: &str, headers: &HeaderMap) -> Result<Who, Unknown> {
    identify_as(s, room, whoami(&s.db, headers).await).await
}

pub(crate) async fn identify_as(s: &ChatState, room: &str, me: Result<Option<crate::auth::Account>, sqlx::Error>) -> Result<Who, Unknown> {
    let me = match me {
        Ok(Some(me)) => me,
        Ok(None) => return Err(Unknown::Reader),
        Err(e) => {
            log::warn!("{room}: cannot read the login: {e}");
            return Err(Unknown::Busy);
        }
    };
    match badges_of(&s.db, me.id).await {
        Ok(groups) => Ok(Who { from: me.name, groups, user_id: me.id }),
        Err(e) => {
            log::warn!("{room}: cannot read the groups of {}: {e}", me.name);
            Err(Unknown::Busy)
        }
    }
}

async fn face_now(db: &PgPool, room: &str, w: &Who) -> Face {
    const BY_ID: &str = concat!("SELECT (EXTRACT(EPOCH FROM u.avatar_at))::bigint, ", crate::oauth::linked_sql!("u"), ", ", crate::about_blocks::has_page_sql!("u"), " FROM users u WHERE u.id = $1");
    let query = sqlx::query_as(BY_ID).bind(w.user_id);
    let looked: Result<Result<Option<FaceRow>, sqlx::Error>, _> = tokio::time::timeout(Duration::from_secs(2), query.fetch_optional(db)).await;
    match looked {
        Ok(Ok(row)) => row.map(|(avatar, oauth_verified, has_page)| Face { avatar, oauth_verified, has_page: Some(has_page) }).unwrap_or_default(),
        Ok(Err(e)) => {
            log::warn!("{room}: cannot read the picture of {}: {e}", w.from);
            Face::default()
        }
        Err(_) => {
            log::warn!("{room}: reading the picture of {} timed out", w.from);
            Face::default()
        }
    }
}

type FaceRow = (Option<i64>, bool, bool);

type FacesRow = (Uuid, String, Option<i64>, Vec<String>, bool, bool);

#[derive(Debug, Default, PartialEq, Eq, Clone, Copy)]
struct Face {
    avatar: Option<i64>,
    oauth_verified: bool,
    has_page: Option<bool>,
}

fn face_key(line: &Line) -> Option<Uuid> {
    line.user_id.filter(|_| line.verified)
}

fn unsized_pictures<'a>(lines: &'a [&mut Line]) -> Vec<&'a str> {
    let mut ids: Vec<&str> = Vec::new();
    for line in lines {
        for id in &line.images {
            if !line.sizes.contains_key(id) && !ids.contains(&id.as_str()) {
                ids.push(id);
            }
        }
    }
    ids
}

async fn fill_sizes(db: &PgPool, lines: &mut [&mut Line]) {
    let ids = unsized_pictures(lines);
    if ids.is_empty() {
        return;
    }
    let found = crate::chat_images::sizes(db, &ids).await;
    put_sizes(lines, &found);
}

fn put_sizes(lines: &mut [&mut Line], found: &Sizes) {
    for line in lines.iter_mut() {
        for id in &line.images {
            if let Some(size) = found.get(id) {
                line.sizes.entry(id.clone()).or_insert(*size);
            }
        }
    }
}

pub(crate) async fn with_sizes<'a>(db: &PgPool, lines: impl IntoIterator<Item = &'a mut Line>) {
    let mut lines: Vec<&mut Line> = lines.into_iter().collect();
    fill_sizes(db, &mut lines).await;
}

pub(crate) fn sizes_field(sizes: &Sizes) -> Option<String> {
    if sizes.is_empty() {
        None
    } else {
        serde_json::to_string(sizes).ok()
    }
}

pub(crate) fn sizes_from(raw: Option<String>) -> Sizes {
    raw.and_then(|raw| serde_json::from_str::<Sizes>(&raw).ok()).map(|all| all.into_iter().filter(|(_, [w, h])| *w > 0 && *h > 0).collect()).unwrap_or_default()
}

pub(crate) async fn with_faces<'a>(db: &PgPool, lines: impl IntoIterator<Item = &'a mut Line>) {
    let mut lines: Vec<&mut Line> = lines.into_iter().collect();
    fill_sizes(db, &mut lines).await;
    let mut ids: Vec<Uuid> = Vec::new();
    for line in &lines {
        if let Some(id) = face_key(line).filter(|id| !ids.contains(id)) {
            ids.push(id);
        }
    }
    if ids.is_empty() {
        return;
    }
    let rows: Vec<FacesRow> = match tokio::time::timeout(
        Duration::from_secs(2),
        sqlx::query_as(concat!(
            "SELECT u.id, u.name, (EXTRACT(EPOCH FROM u.avatar_at))::bigint,
                    ARRAY(SELECT h.name FROM held_names h WHERE h.user_id = u.id AND h.until > now())::text[], ",
            crate::oauth::linked_sql!("u"),
            ", ",
            crate::about_blocks::has_page_sql!("u"),
            " FROM users u WHERE u.id = ANY($1::uuid[])",
        ))
        .bind(&ids)
        .fetch_all(db),
    )
    .await
    {
        Ok(Ok(rows)) => rows,
        Ok(Err(e)) => {
            log::warn!("cannot read the pictures for {} lines: {e}", lines.len());
            return;
        }
        Err(_) => {
            log::warn!("reading the pictures for {} lines timed out", lines.len());
            return;
        }
    };
    for line in lines {
        let Some(id) = face_key(line) else { continue };
        let row = rows.iter().find(|(row, ..)| *row == id).filter(|(_, name, _, held, _, _)| *name == line.from || held.iter().any(|h| *h == line.from));
        line.avatar = row.and_then(|(_, _, v, _, _, _)| *v);
        line.oauth_verified = row.is_some_and(|(_, _, _, _, linked, _)| *linked);
        line.has_page = row.map(|(_, _, _, _, _, has_page)| *has_page);
    }
}

async fn shut_out(s: &ChatState, pass: &mut Pass, server: &str, channel: &str, who: &Option<Who>) -> bool {
    let person = (viewer_of(who), s.is_admin(who.as_ref()));
    pass.is(person);
    for (_, seen) in pass.news() {
        if seen.contains(channel) {
            continue;
        }
        match crate::groups::may_see_text(&s.db, server, channel, person.0, person.1).await {
            Ok(true) => {}
            Ok(false) => return true,
            Err(e) => {
                log::warn!("{server}/{channel}: cannot read the channel's roles: {e}");
                pass.ask_again(server);
            }
        }
    }
    false
}

async fn handle(s: ChatState, name: String, server: String, ip: String, headers: HeaderMap, mut socket: WebSocket) {
    let Some(first) = first_text(&mut socket).await else { return };
    let Ok(In::Hello(hello)) = serde_json::from_str::<In>(&first) else {
        let _ = send(&mut socket, &Out::Error { error: "say hello first" }).await;
        return;
    };
    let mut login = s.gateway.logins().hold(session_hash(&headers), None);
    let (mut who, reader) = match identify(&s, &name, &headers).await {
        Ok(who) => (Some(who), false),
        Err(Unknown::Busy) => (None, false),
        Err(Unknown::Reader) => (None, true),
    };
    if who.is_some() || reader {
        login.belongs_to(viewer_of(&who));
    }
    let channel = name.strip_prefix(server.as_str()).and_then(|rest| rest.strip_prefix('/')).unwrap_or("");
    let user = who.as_ref().map(|w| w.user_id);
    let mut pass = s.gateway.access().pass((user, s.is_admin(who.as_ref())));
    pass.follow(&server);
    match crate::groups::may_see_text(&s.db, &server, channel, user, s.is_admin(who.as_ref())).await {
        Ok(true) => {}
        Ok(false) => {
            let _ = send(&mut socket, &Out::Error { error: NO_SUCH_CHANNEL }).await;
            return;
        }
        Err(e) => {
            log::warn!("{name}: cannot read the channel's roles: {e}");
            let _ = send(&mut socket, &Out::Error { error: "chat is busy, try again" }).await;
            return;
        }
    }

    let Some(Joined { mut rx, lease: _lease }) = s.join(&name, &ip).await else {
        let _ = send(&mut socket, &Out::Error { error: "too many tabs" }).await;
        return;
    };
    if send(&mut socket, &Out::Ready { reader }).await.is_err() {
        return;
    }
    let mut last_seen = (0, 0);
    if let Some(since) = hello.since.as_deref().filter(|id| is_stream_id(id)) {
        last_seen = id_parts(since);
        let mut failed = false;
        for line in after(&s, &name, since, viewer_of(&who)).await {
            let id = id_parts(&line.id);
            if id <= last_seen {
                continue;
            }
            last_seen = id;
            if login.over() {
                close_for_login(&mut socket).await;
                failed = true;
                break;
            }
            if shut_out(&s, &mut pass, &server, channel, &who).await {
                let _ = send(&mut socket, &Out::Error { error: NO_SUCH_CHANNEL }).await;
                failed = true;
                break;
            }
            if send(&mut socket, &Out::Message(&line)).await.is_err() {
                failed = true;
                break;
            }
        }
        if failed {
            return;
        }
    }
    let shown = |who: &Option<Who>| match who {
        Some(w) => w.from.clone(),
        None if reader => "a reader".to_owned(),
        None => "somebody (database down, reading only)".to_owned(),
    };
    log::info!("{name}: {} joined", shown(&who));

    let mut beat = Heartbeat::standard();
    let mut shutdown = s.shutdown.clone();
    let mut vpn = crate::vpn::Once::default();
    loop {
        if login.over() {
            close_for_login(&mut socket).await;
            break;
        }
        if shut_out(&s, &mut pass, &server, channel, &who).await {
            let _ = send(&mut socket, &Out::Error { error: NO_SUCH_CHANNEL }).await;
            break;
        }
        tokio::select! {
            _ = pass.rung() => {}
            _ = login.rung() => {}
            event = rx.recv() => match event {
                Ok(Event::Line(line, frame, _)) => {
                    let id = id_parts(&line.id);
                    if id <= last_seen { continue; }
                    last_seen = id;
                    if send_frame(&mut socket, frame).await.is_err() { break; }
                }
                Ok(Event::Count(_, frame) | Event::React(_, frame, _) | Event::Delete(_, frame, _) | Event::Embed(_, frame, _)) => {
                    if send_frame(&mut socket, frame).await.is_err() { break; }
                }
                Err(broadcast::error::RecvError::Lagged(n)) => {
                    let missed = format!("missed {n} lines");
                    if send(&mut socket, &Out::Error { error: &missed }).await.is_err() { break; }
                }
                Err(broadcast::error::RecvError::Closed) => break,
            },
            b = beat.next() => {
                if b == Beat::Silent {
                    log::info!("{name}: {} went silent, dropping", shown(&who));
                    break;
                }
                if !ping(&mut socket).await { break; }
            }
            _ = shutdown.changed() => {
                let goodbye = Message::Close(Some(CloseFrame { code: 1001, reason: "draining".into() }));
                let _ = tokio::time::timeout(SEND_TIMEOUT, socket.send(goodbye)).await;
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
                let (text, image, images, video, audio, reply) = match serde_json::from_str::<In>(&text) {
                    Ok(In::Say { .. }) if reader => {
                        let _ = send(&mut socket, &Out::Error { error: LOG_IN }).await;
                        continue;
                    }
                    Ok(In::Say { text, image, images, video, audio, reply, .. }) => (text, image, images, video, audio, reply),
                    Ok(In::React { id, .. }) if reader => {
                        let _ = send(&mut socket, &Out::ReactRefused { error: reactions::LOG_IN, react: &id, wait: None }).await;
                        continue;
                    }
                    Ok(In::React { id, emoji, on, .. }) => {
                        let reacted = on_react(&s, &name, &name, &server, &mut who, &headers, (&id, &emoji, on)).await;
                        if let Err((error, wait)) = reacted {
                            let _ = send(&mut socket, &Out::ReactRefused { error, react: &id, wait }).await;
                        }
                        continue;
                    }
                    _ => continue,
                };
                let (text, images, video, audio) = match parse_say(text, image, images, video, audio) {
                    Ok(Some(say)) => say,
                    Ok(None) => continue,
                    Err(why) => {
                        let _ = send(&mut socket, &Out::Error { error: why }).await;
                        continue;
                    }
                };
                if who.is_none() {
                    match identify(&s, &name, &headers).await {
                        Ok(w) => {
                            who = Some(w);
                            log::info!("{name}: the reader is {}", shown(&who));
                        }
                        Err(Unknown::Busy) => {
                            let _ = send(&mut socket, &Out::Error { error: "chat is busy, try again" }).await;
                            continue;
                        }
                        Err(Unknown::Reader) => {
                            let _ = send(&mut socket, &Out::Error { error: LOG_IN }).await;
                            continue;
                        }
                    }
                }
                let Some(w) = who.as_ref() else { continue };
                if let Err(wait) = s.limiter.take(w.user_id, &name).await {
                    let _ = send(&mut socket, &slow(wait)).await;
                    continue;
                }
                if vpn.check(&s, Some(w.user_id), &ip, VPN_GROUP_ROUTE, Some(&server)).await.blocked() {
                    let _ = send(&mut socket, &VPN_FRAME).await;
                    continue;
                }
                if let Err(why) = accept(&s, &name, &server, w, &text, &images, (video.as_deref(), audio.as_deref()), reply.as_deref(), None, &Saved::default()).await {
                    let _ = send(&mut socket, &why.frame()).await;
                    continue;
                }
                crate::ip_bans::seen(&s.db, &s.redis, w.user_id, &ip);
            }
        }
    }

    log::info!("{name}: {} left", shown(&who));
}

#[derive(Clone, Copy, PartialEq, Debug)]
struct Tier {
    burst: f64,
    window: Duration,
}

impl Tier {
    fn per_sec(self) -> f64 {
        self.burst / self.window.as_secs_f64()
    }
}

struct Bucket {
    tokens: f64,
    at: Instant,
}

impl Bucket {
    fn new(tier: Tier, now: Instant) -> Self {
        Bucket { tokens: tier.burst, at: now }
    }

    fn refill(&mut self, tier: Tier, now: Instant) {
        self.tokens = (self.tokens + now.duration_since(self.at).as_secs_f64() * tier.per_sec()).min(tier.burst);
        self.at = now;
    }

    fn take(&mut self, tier: Tier, now: Instant) -> Result<(), Duration> {
        self.refill(tier, now);
        if self.tokens >= 1.0 {
            self.tokens -= 1.0;
            return Ok(());
        }
        Err(Duration::from_secs_f64((1.0 - self.tokens) / tier.per_sec()))
    }

    fn is_full(&self, tier: Tier, now: Instant) -> bool {
        self.tokens + now.duration_since(self.at).as_secs_f64() * tier.per_sec() >= tier.burst
    }
}

pub(crate) struct Limiter {
    inner: std::sync::Mutex<Buckets>,
    tier: Tier,
    kind: &'static str,
    shared: Option<Redis>,
}

struct Buckets {
    by_speaker: HashMap<(Uuid, String), Bucket>,
    swept: Instant,
}

impl Limiter {
    fn new() -> Self {
        Limiter { inner: std::sync::Mutex::new(Buckets { by_speaker: HashMap::new(), swept: Instant::now() }), tier: LOGIN_TIER, kind: "say", shared: None }
    }

    fn for_reactions() -> Self {
        Limiter { tier: REACT_TIER, kind: "react", ..Limiter::new() }
    }

    fn sharing(self, redis: Redis) -> Self {
        Limiter { shared: Some(redis), ..self }
    }

    pub(crate) async fn take(&self, speaker: Uuid, room: &str) -> Result<(), Duration> {
        let Some(redis) = &self.shared else { return self.take_at(speaker, room, Instant::now()) };
        let key = bucket_key(self.kind, speaker, room);
        let shared = match take_shared(redis, &key, self.tier).await {
            Ok(wait_ms) => Some(wait_ms),
            Err(e) => {
                log::warn!("chat {} bucket: redis: {e}. this instance's own bucket decides", self.kind);
                None
            }
        };
        decide(shared, || self.take_at(speaker, room, Instant::now()))
    }

    fn take_at(&self, speaker: Uuid, room: &str, now: Instant) -> Result<(), Duration> {
        let tier = self.tier;
        let mut inner = self.inner.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        let Buckets { by_speaker, swept } = &mut *inner;
        if now.duration_since(*swept) >= SWEEP_EVERY {
            *swept = now;
            by_speaker.retain(|_, bucket| !bucket.is_full(tier, now));
        }
        by_speaker.entry((speaker, room.to_owned())).or_insert_with(|| Bucket::new(tier, now)).take(tier, now)
    }
}

const TAKE: &str = r"
local burst = tonumber(ARGV[1])
local rate = tonumber(ARGV[2])
local t = redis.call('TIME')
local now = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)
local got = redis.call('HMGET', KEYS[1], 'tokens', 'at')
local tokens = tonumber(got[1]) or burst
local at = tonumber(got[2]) or now
tokens = math.min(burst, tokens + math.max(0, now - at) * rate)
local wait = 0
if tokens >= 1 then
  tokens = tokens - 1
else
  wait = math.ceil((1 - tokens) / rate)
end
redis.call('HSET', KEYS[1], 'tokens', tostring(tokens), 'at', now)
redis.call('PEXPIRE', KEYS[1], math.ceil(burst / rate) + 1000)
return wait
";

const SHARED_LIMIT: Duration = Duration::from_secs(1);

fn bucket_key(kind: &str, speaker: Uuid, room: &str) -> String {
    format!("chatbucket:{kind}:{room}|{speaker}")
}

async fn take_shared(redis: &Redis, key: &str, tier: Tier) -> Result<u64, String> {
    let mut con = redis.clone();
    let mut cmd = redis::cmd("EVAL");
    cmd.arg(TAKE).arg(1).arg(key).arg(tier.burst).arg(tier.per_sec() / 1000.0);
    match tokio::time::timeout(SHARED_LIMIT, cmd.query_async::<u64>(&mut con)).await {
        Ok(Ok(wait_ms)) => Ok(wait_ms),
        Ok(Err(e)) => Err(e.to_string()),
        Err(_) => Err("timed out".into()),
    }
}

fn decide(shared: Option<u64>, local: impl FnOnce() -> Result<(), Duration>) -> Result<(), Duration> {
    match shared {
        Some(0) => Ok(()),
        Some(wait_ms) => Err(Duration::from_millis(wait_ms)),
        None => local(),
    }
}

#[allow(clippy::type_complexity)]
pub(crate) fn parse_say(text: String, image: Option<String>, images: Vec<String>, video: Option<String>, audio: Option<String>) -> Result<Option<(String, Vec<String>, Option<String>, Option<String>)>, &'static str> {
    let text = clean_lines(&text);
    let images = picture_ids(image, images)?;
    let video = video_id(video)?;
    let audio = audio_id(audio)?;
    let chars = crate::emotes::shown_chars(&text);
    if chars == 0 && images.is_empty() && video.is_none() && audio.is_none() {
        return Ok(None);
    }
    if chars > MAX_TEXT_CHARS || text.chars().count() > crate::emotes::max_raw_chars(MAX_TEXT_CHARS) {
        return Err("too long");
    }
    Ok(Some((text, images, video, audio)))
}

pub(crate) fn audio_id(audio: Option<String>) -> Result<Option<String>, &'static str> {
    match audio.as_deref().map(str::trim).filter(|v| !v.is_empty()) {
        None => Ok(None),
        Some(raw) => Uuid::parse_str(raw).map(|id| Some(id.to_string())).map_err(|_| BAD_AUDIO),
    }
}

pub(crate) async fn audio_of(db: &sqlx::PgPool, id: Option<&str>, who: Option<Uuid>) -> Result<Option<Audio>, AudioRefusal> {
    let Some(id) = id else { return Ok(None) };
    match crate::media::check(db, crate::media::Kind::Audio, id, who).await? {
        Ok(()) => {}
        Err(crate::media::Refusal::Missing) => return Err(AudioRefusal::Words(NO_SUCH_AUDIO)),
        Err(crate::media::Refusal::NotYours) => return Err(AudioRefusal::Words(NOT_YOUR_AUDIO)),
    }
    match crate::chat_audio::meta_of(db, id).await? {
        Some((duration_ms, peaks)) => Ok(Some(Audio { id: id.to_owned(), duration_ms, peaks })),
        None => Err(AudioRefusal::Words(NO_SUCH_AUDIO)),
    }
}

pub(crate) enum AudioRefusal {
    Words(&'static str),
    Db(sqlx::Error),
}

impl From<sqlx::Error> for AudioRefusal {
    fn from(e: sqlx::Error) -> Self {
        AudioRefusal::Db(e)
    }
}

pub(crate) const BAD_AUDIO: &str = "bad voice message";
pub(crate) const NO_SUCH_AUDIO: &str = "no such voice message";
pub(crate) const NOT_YOUR_AUDIO: &str = "not your voice message";

pub(crate) fn video_id(video: Option<String>) -> Result<Option<String>, &'static str> {
    match video.as_deref().map(str::trim).filter(|v| !v.is_empty()) {
        None => Ok(None),
        Some(raw) => Uuid::parse_str(raw).map(|id| Some(id.to_string())).map_err(|_| "bad video"),
    }
}

async fn video_of(db: &sqlx::PgPool, name: &str, id: Option<&str>, who: Option<Uuid>) -> Result<Option<Video>, &'static str> {
    let Some(id) = id else { return Ok(None) };
    let busy = |e: sqlx::Error| {
        log::warn!("{name}: video: {e}");
        "chat is busy, try again"
    };
    match crate::media::check(db, crate::media::Kind::Video, id, who).await.map_err(busy)? {
        Ok(()) => {}
        Err(crate::media::Refusal::Missing) => return Err("no such video"),
        Err(crate::media::Refusal::NotYours) => return Err(NOT_YOUR_VIDEO),
    }
    match crate::chat_videos::video_of(db, id).await.map_err(busy)? {
        Some(video) => Ok(Some(video)),
        None => Err("no such video"),
    }
}

pub(crate) const NOT_YOUR_PICTURE: &str = "not your picture";
pub(crate) const NOT_YOUR_VIDEO: &str = "not your video";

pub(crate) async fn mark_posted(db: &sqlx::PgPool, place: &crate::media::Place, images: &[String], video: Option<&Video>, audio: Option<&Audio>) -> Result<(), sqlx::Error> {
    use crate::media::{mark_posted, Kind};
    let mut pictures: Vec<&str> = images.iter().map(String::as_str).collect();
    if let Some(video) = video {
        pictures.push(&video.poster);
        mark_posted(db, Kind::Video, &[&video.id], place).await?;
    }
    if let Some(audio) = audio {
        mark_posted(db, Kind::Audio, &[&audio.id], place).await?;
    }
    mark_posted(db, Kind::Image, &pictures, place).await
}

pub(crate) enum Refused {
    Words(&'static str),
    Wait(&'static str, u64),
}

impl Refused {
    pub(crate) fn parts(&self) -> (&'static str, Option<u64>) {
        match self {
            Refused::Words(error) => (error, None),
            Refused::Wait(error, wait) => (error, Some(*wait)),
        }
    }

    fn frame(&self) -> Out<'static> {
        match self {
            Refused::Words(error) => Out::Error { error },
            Refused::Wait(error, wait) => Out::Slow { error, wait: *wait },
        }
    }
}

impl From<send_once::Broke> for Refused {
    fn from(broke: send_once::Broke) -> Self {
        match broke {
            send_once::Broke::Busy => Refused::Wait(SLOW_DOWN, 1000),
            send_once::Broke::Crashed => Refused::Words("chat is busy, try again"),
        }
    }
}

impl From<&'static str> for Refused {
    fn from(words: &'static str) -> Self {
        Refused::Words(words)
    }
}

const TIMED_OUT: &str = "timed out";
const COOLDOWN: &str = "cooldown";
const CHANNEL_COOLDOWN: &str = "channel cooldown";

type Membership = (bool, bool, Option<i64>, i32, i32, bool, bool, Option<i64>, Option<Uuid>, Option<String>);
type Cooldowns = Vec<(String, i64, &'static str)>;

fn filter_skips(owner: bool, bypass: bool) -> bool {
    owner || bypass
}

async fn say_standing(db: &PgPool, server: &str, channel: &str, id: Uuid, admin: bool) -> Result<(bool, Cooldowns, Option<i64>, Option<(Uuid, String)>), Refused> {
    let standing: Result<Option<Membership>, sqlx::Error> = sqlx::query_as(concat!(
        "SELECT m.owner,
                EXISTS (SELECT 1 FROM role_members rm JOIN roles r ON r.id = rm.role_id
                         WHERE rm.user_id = $1 AND r.group_name = $2 AND (r.perms & 4) <> 0),
                (SELECT (EXTRACT(EPOCH FROM (t.until - now())) * 1000)::bigint FROM timeouts t
                  WHERE t.group_name = $2 AND t.user_id = $1 AND t.until > now()),
                (SELECT COALESCE(max(r.cooldown), 0) FROM role_members rm JOIN roles r ON r.id = rm.role_id
                  WHERE rm.user_id = $1 AND r.group_name = $2),
                COALESCE((SELECT c.cooldown FROM channels c WHERE c.server = $2 AND c.name = $3 AND c.kind = 'text'), 0),
                EXISTS (SELECT 1 FROM groups g WHERE g.name = $2 AND g.shield_id IS NOT NULL),
                EXISTS (SELECT 1 FROM role_members rm JOIN roles r ON r.id = rm.role_id
                         WHERE rm.user_id = $1 AND r.group_name = $2 AND (r.perms & $4) <> 0),
                (SELECT a.version FROM group_automod a WHERE a.group_name = $2 AND a.enabled),
                (SELECT c.uid FROM channels c WHERE c.server = $2 AND c.name = $3),
                (SELECT ",
        key_sql!("c"),
        " FROM channels c WHERE c.server = $2 AND c.name = $3)
         FROM memberships m WHERE m.user_id = $1 AND m.group_name = $2",
    ))
    .bind(id)
    .bind(server)
    .bind(channel)
    .bind(crate::group_mod::FILTER)
    .fetch_optional(db)
    .await;
    let (owner, manages, timed_out, role_secs, channel_secs, shielded, bypass, automod, uid, key) = match standing {
        Ok(Some(standing)) => standing,
        Ok(None) => return Err("join the group first".into()),
        Err(e) => {
            log::warn!("{server}/{channel}: membership: {e}");
            return Err("chat is busy, try again".into());
        }
    };
    if let Some(ms) = timed_out {
        return Err(Refused::Wait(TIMED_OUT, ms.max(1) as u64));
    }
    let mut cooldowns: Cooldowns = Vec::new();
    let free = owner || admin;
    if role_secs > 0 && !free {
        cooldowns.push((format!("cd:{server}:{id}"), i64::from(role_secs) * 1000, COOLDOWN));
    }
    if channel_secs > 0 && !free && !manages {
        cooldowns.push((format!("cdc:{server}/{channel}:{id}"), i64::from(channel_secs) * 1000, CHANNEL_COOLDOWN));
    }
    let watched = automod.filter(|_| !filter_skips(owner, bypass));
    Ok((shielded, cooldowns, watched, uid.zip(key)))
}

async fn screen(s: &ChatState, server: &str, id: Uuid, version: i64, text: &str) -> Result<Option<String>, Refused> {
    let matcher = match crate::group_automod::matcher_for(&s.db, server, version).await {
        Ok(matcher) => matcher,
        Err(e) => {
            log::warn!("{server}: automod: {e}");
            return Err("chat is busy, try again".into());
        }
    };
    if matcher.is_empty() {
        return Ok(None);
    }
    if matcher.settings.mode == crate::automod::Mode::Censor {
        return Ok(matcher.censor(text));
    }
    let Some(hit) = matcher.find(text) else { return Ok(None) };
    match crate::group_automod::punish(&s.db, &s.redis, server, id, &matcher, &hit.word).await {
        Ok(crate::group_automod::Verdict::Warned { count, of }) => Err(crate::group_automod::warn_words(count, of).into()),
        Ok(crate::group_automod::Verdict::TimedOut(ms)) => Err(Refused::Wait(TIMED_OUT, ms)),
        Ok(crate::group_automod::Verdict::Banned) => Err(crate::group_automod::NOT_ALLOWED.into()),
        Err(e) => {
            log::warn!("{server}: automod: {e}");
            Err(crate::group_automod::NOT_ALLOWED.into())
        }
    }
}

const SPEND: &str = r#"
local left = {}
local free = true
for i, key in ipairs(KEYS) do
  left[i] = redis.call('PTTL', key)
  local most = tonumber(ARGV[i])
  if left[i] > most then
    redis.call('PEXPIRE', key, most)
    left[i] = most
  end
  if left[i] > 0 then free = false end
end
if free then
  for i, key in ipairs(KEYS) do
    redis.call('SET', key, '1', 'PX', ARGV[i])
  end
end
return left
"#;

async fn spend_cooldowns(redis: &Redis, room: &str, cooldowns: &Cooldowns) -> Result<(), Refused> {
    if cooldowns.is_empty() {
        return Ok(());
    }
    let mut spend = redis::cmd("EVAL");
    spend.arg(SPEND).arg(cooldowns.len());
    for (key, _, _) in cooldowns {
        spend.arg(key);
    }
    for (_, ms, _) in cooldowns {
        spend.arg(*ms);
    }
    let left: Vec<i64> = match spend.query_async(&mut redis.clone()).await {
        Ok(left) => left,
        Err(e) => {
            log::warn!("{room}: cooldown: {e}");
            return Err("chat is down, try again".into());
        }
    };
    match cooldowns.iter().zip(&left).filter(|(_, ms)| **ms > 0).map(|((_, _, words), ms)| (*ms, *words)).max() {
        Some((ms, words)) => Err(Refused::Wait(words, ms as u64)),
        None => Ok(()),
    }
}

pub(crate) async fn may_say(db: &PgPool, redis: &Redis, server: &str, channel: &str, id: Uuid, admin: bool) -> Result<(), Refused> {
    let (_, cooldowns, _, _) = say_standing(db, server, channel, id, admin).await?;
    spend_cooldowns(redis, &format!("{server}/{channel}"), &cooldowns).await
}

#[derive(Debug, Default, PartialEq, Eq)]
pub(crate) struct Said {
    pub(crate) id: Option<String>,
    pub(crate) censored: Option<String>,
    pub(crate) again: bool,
}

pub(crate) struct Say {
    pub(crate) text: String,
    pub(crate) images: Vec<String>,
    pub(crate) video: Option<String>,
    pub(crate) audio: Option<String>,
    pub(crate) reply: Option<String>,
    pub(crate) meant: Option<Uuid>,
}

pub(crate) async fn accept_once(s: &ChatState, room: &str, server: &str, w: &Who, say: Say, key: Option<&str>) -> Result<Said, Refused> {
    let key = send_once::key_of(Some(w.user_id), "chat", send_once::clean(key)?);
    let (at, place, me) = (s.clone(), room.to_owned(), w.user_id);
    let find = move |made| said_before(at.clone(), place.clone(), me, say.meant, made);
    let (at, place, server, w) = (s.clone(), room.to_owned(), server.to_owned(), w.clone());
    let write = |saved| async move { accept(&at, &place, &server, &w, &say.text, &say.images, (say.video.as_deref(), say.audio.as_deref()), say.reply.as_deref(), say.meant, &saved).await };
    send_once::once(&s.redis, key, find, write).await
}

async fn said_before(s: ChatState, room: String, me: Uuid, meant: Option<Uuid>, made: serde_json::Value) -> Result<Option<Said>, Refused> {
    let Some(id) = made.as_str().filter(|id| is_stream_id(id)) else { return Ok(None) };
    let said = match history::line_at(&s.db, &mut s.redis.clone(), &room, id).await {
        Ok(line) => line.filter(|line| face_key(line) == Some(me)).map(|line| Said { id: Some(line.id), censored: None, again: true }),
        Err(_) => return Err("chat is busy, try again".into()),
    };
    if said.is_none() && meant.is_some() {
        match crate::notify::channel_uid(&s.db, room.split_once('/').unwrap_or_default()).await {
            Ok(now) if now == meant => {}
            Ok(_) => return Err(crate::groups::CHANNEL_CHANGED.into()),
            Err(_) => return Err("chat is busy, try again".into()),
        }
    }
    Ok(said)
}

#[allow(clippy::too_many_arguments)]
pub(crate) async fn accept(s: &ChatState, room: &str, server: &str, w: &Who, text: &str, images: &[String], (video, audio): (Option<&str>, Option<&str>), reply: Option<&str>, meant: Option<Uuid>, saved: &Saved) -> Result<Said, Refused> {
    let id = w.user_id;
    let channel = room.strip_prefix(server).and_then(|rest| rest.strip_prefix('/')).unwrap_or("");
    let (shielded, cooldowns, automod, place) = say_standing(&s.db, server, channel, id, s.is_admin(Some(w))).await?;
    if meant.is_some() && meant != place.as_ref().map(|(uid, _)| *uid) {
        return Err(crate::groups::CHANNEL_CHANGED.into());
    }
    let Some((channel_uid, lines_key)) = place else { return Err("chat is busy, try again".into()) };
    if shielded {
        return Err(crate::shield_groups::SHIELDED.into());
    }
    let uploader = Some(id);
    pictures_exist(&s.db, room, images, uploader).await?;
    let video = video_of(&s.db, room, video, uploader).await?;
    let audio = match audio_of(&s.db, audio, uploader).await {
        Ok(audio) => audio,
        Err(AudioRefusal::Words(words)) => return Err(words.into()),
        Err(AudioRefusal::Db(e)) => {
            log::warn!("{room}: audio: {e}");
            return Err("chat is busy, try again".into());
        }
    };
    pictures_allowed(&s.db, room, server, images, video.as_ref()).await?;
    let mut settled = crate::emotes::settle(&s.db, Some(id), text, Some(server)).await;
    let mut censored = false;
    if let Some(version) = automod {
        if let Some(masked) = screen(s, server, id, version, &settled).await? {
            settled = masked;
            censored = true;
        }
    }
    let text = settled.as_str();
    let reply = match reply {
        Some(id) => Some(reply_to(s, room, id).await?),
        None => None,
    };
    let (face, mentions) = tokio::join!(face_now(&s.db, room, w), crate::mentions::resolve(&s.db, text));
    let avatar = face.avatar.map(|v| v.to_string());
    spend_cooldowns(&s.redis, room, &cooldowns).await?;
    let mut r = s.redis.clone();
    if !images.is_empty() || video.is_some() || audio.is_some() {
        if let Err(e) = mark_posted(&s.db, &crate::media::Place::group(&lines_key, server), images, video.as_ref(), audio.as_ref()).await {
            log::warn!("{room}: posted: {e}");
            return Err("chat is busy, try again".into());
        }
    }
    let groups = if w.groups.is_empty() { String::new() } else { serde_json::to_string(&w.groups).unwrap_or_default() };
    let uid = id.to_string();
    let mut fields = vec![("from", w.from.as_str()), ("text", text), ("v", "1"), ("uid", uid.as_str())];
    if !groups.is_empty() {
        fields.push(("g", groups.as_str()));
    }
    if let Some(avatar) = &avatar {
        fields.push(("a", avatar.as_str()));
    }
    if face.oauth_verified {
        fields.push(("o", "1"));
    }
    if let Some(has_page) = face.has_page {
        fields.push(("page", if has_page { "1" } else { "0" }));
    }
    if let Some(image) = images.first() {
        fields.push(("img", image.as_str()));
    }
    let rest = if images.len() > 1 { Some(images[1..].join(",")) } else { None };
    if let Some(rest) = &rest {
        fields.push(("imgs", rest.as_str()));
    }
    let dim = if images.is_empty() { None } else { sizes_field(&crate::chat_images::sizes(&s.db, &images.iter().map(String::as_str).collect::<Vec<_>>()).await) };
    if let Some(dim) = &dim {
        fields.push(("dim", dim.as_str()));
    }
    let vid = video.as_ref().map(Video::stored);
    if let Some(vid) = &vid {
        fields.push(("vid", vid.as_str()));
    }
    let aud = audio.as_ref().map(Audio::stored);
    if let Some(aud) = &aud {
        fields.push(("aud", aud.as_str()));
    }
    let quoted = reply.as_ref().and_then(|r| serde_json::to_string(r).ok());
    if let Some(quoted) = &quoted {
        fields.push(("r", quoted.as_str()));
    }
    let named = mentions.join(",");
    if !named.is_empty() {
        fields.push(("m", named.as_str()));
    }
    let Held { mut tx, room, slot, .. } = match hold(&s.db, channel_uid).await {
        Ok(Some(held)) => held,
        Ok(None) => return Err("chat is busy, try again".into()),
        Err(e) => {
            log::warn!("{room}: channel: {}", e.message());
            return Err("chat is busy, try again".into());
        }
    };
    let room = room.as_str();
    let files = crate::let_go::files_of(images, video.as_ref(), audio.as_ref());
    match crate::let_go::hold_for_a_post(&mut tx, &files).await {
        Ok(None) => {}
        Ok(Some(crate::media::Kind::Video)) => return Err("no such video".into()),
        Ok(Some(crate::media::Kind::Audio)) => return Err(NO_SUCH_AUDIO.into()),
        Ok(Some(_)) => return Err("no such picture".into()),
        Err(e) => {
            log::warn!("{room}: files: {e}");
            return Err("chat is busy, try again".into());
        }
    }
    let key = room_key(room);
    let mut add = redis::pipe();
    add.atomic();
    crate::let_go::note_room(&mut add, &files, channel_uid);
    let added: Result<(Option<String>, bool), _> = add
        .xadd_maxlen(&key, StreamMaxlen::Approx(KEEP_LINES), "*", &fields)
        .expire(&key, ROOM_TTL_SECS)
        .expire(gone_key(room), ROOM_TTL_SECS)
        .ignore()
        .query_async(&mut r)
        .await;
    if let Err(e) = tx.rollback().await {
        log::warn!("{room}: channel not let go: {e}");
    }
    drop(slot);
    let id = match added {
        Ok((id, _)) => id,
        Err(e) => {
            log::warn!("{room}: xadd: {e}");
            return Err("chat is down, try again".into());
        }
    };
    if let Some(id) = &id {
        saved.keep(&serde_json::json!(id)).await;
        crate::trending::bump(&s.redis, server, crate::trending::Event::Line);
    }
    let named = mentions.clone();
    if s.saves() {
        if let Some(id) = &id {
            remember(s, (room, channel_uid), id, w, text, images, (vid.as_deref(), aud.as_deref()), reply, mentions);
        }
    }
    if let Some(line) = &id {
        if let Some(url) = crate::unfurl::wanted(text) {
            let job = crate::unfurl::Job::Room { room: room.to_owned(), server: server.to_owned(), id: line.clone(), user: w.user_id, url, at: crate::unfurl::now_ms() };
            crate::unfurl::enqueue(&mut r, &job).await;
        }
    }
    if let Some(id) = &id {
        notify_line(s, room, crate::notify::Line::Said { channel: channel_uid, id: id.clone() }, w.user_id, text, named);
    }
    Ok(Said { id, censored: censored.then_some(settled), again: false })
}

pub(crate) fn media_on(line: &Line) -> Vec<(crate::media::Kind, &str)> {
    use crate::media::Kind;
    let pictures = line.image.iter().chain(&line.images).chain(line.video.iter().map(|v| &v.poster)).chain(line.embed.iter().filter_map(|e| e.image.as_ref()).map(|i| &i.id)).map(|id| (Kind::Image, id.as_str()));
    let video = line.video.iter().map(|v| (Kind::Video, v.id.as_str()));
    let audio = line.audio.iter().map(|a| (Kind::Audio, a.id.as_str()));
    pictures.chain(video).chain(audio).collect()
}

const DELETED_SECS: u64 = 600;

fn deleted_key(channel: Uuid, id: &str) -> String {
    format!("deleted:{channel}:{id}")
}

pub(crate) async fn was_deleted(r: &Redis, channel: Uuid, id: &str) -> Result<bool, redis::RedisError> {
    r.clone().exists(deleted_key(channel, id)).await
}

pub(crate) async fn remove_line(Held { uid, mut tx, room, key, slot }: Held, r: &mut Redis, id: &str, admins: &[Uuid]) -> Result<(), crate::ApiError> {
    let room = room.as_str();
    reactions::lock_line(&mut tx, &format!("{key} {id}")).await?;
    let oldest: StreamRangeReply = r.xrange_count(room_key(room), "-", "+", 1).await?;
    let unquoted = oldest.ids.first().map_or(0, |line| id_parts(&line.id).0).saturating_sub(DELETED_SECS * 1000);
    let _: () = redis::pipe()
        .atomic()
        .set_ex(deleted_key(uid, id), 1, DELETED_SECS)
        .zrembyscore(gone_key(room), "-inf", unquoted)
        .zadd(gone_key(room), id, chrono::Utc::now().timestamp_millis())
        .expire(gone_key(room), ROOM_TTL_SECS)
        .xdel(room_key(room), &[id])
        .query_async(r)
        .await?;
    let dropped = crate::notify::drop_line(&mut tx, r, room, &key, uid, id, admins).await?;
    if !crate::slots::is_preview() {
        history::unquote(&mut *tx, &key, id).await?;
        sqlx::query("DELETE FROM chat_lines WHERE channel = $1 AND id = $2").bind(&key).bind(id).execute(&mut *tx).await?;
    }
    crate::pins::unquote(&mut *tx, room, id).await?;
    sqlx::query("DELETE FROM chat_reactions WHERE channel = $1 AND line_id = $2").bind(&key).bind(id).execute(&mut *tx).await?;
    sqlx::query("DELETE FROM chat_embeds WHERE channel = $1 AND line_id = $2").bind(&key).bind(id).execute(&mut *tx).await?;
    tx.commit().await?;
    drop(slot);
    crate::notify::tell_dropped(r, dropped).await;
    let key = react_key(room);
    let _: (Option<String>, bool) = redis::pipe()
        .atomic()
        .xadd_maxlen(&key, StreamMaxlen::Approx(KEEP_REACTS), "*", &[("del", id)])
        .expire(&key, ROOM_TTL_SECS)
        .query_async(r)
        .await?;
    Ok(())
}

pub(crate) async fn publish_embed(r: &mut Redis, room: &str, id: &str, embed: Option<&crate::unfurl::Embed>) -> Result<(), crate::ApiError> {
    let stored = embed.and_then(|e| serde_json::to_string(e).ok()).unwrap_or_default();
    let key = react_key(room);
    let _: (Option<String>, bool) = redis::pipe()
        .atomic()
        .xadd_maxlen(&key, StreamMaxlen::Approx(KEEP_REACTS), "*", &[("emb", id), ("e", stored.as_str())])
        .expire(&key, ROOM_TTL_SECS)
        .query_async(r)
        .await?;
    Ok(())
}

async fn reply_to(s: &ChatState, room: &str, id: &str) -> Result<Reply, Refused> {
    if !is_stream_id(id) {
        return Err(NO_SUCH_LINE.into());
    }
    match history::line_at(&s.db, &mut s.redis.clone(), room, id).await {
        Ok(Some(line)) => Ok(Reply::of(&line)),
        Ok(None) => Err(NO_SUCH_LINE.into()),
        Err(_) => Err("chat is busy, try again".into()),
    }
}

#[allow(clippy::too_many_arguments)]
async fn on_react(
    s: &ChatState,
    at: &str,
    room: &str,
    server: &str,
    who: &mut Option<Who>,
    headers: &HeaderMap,
    (id, emoji, on): (&str, &str, bool),
) -> Result<(), (&'static str, Option<u64>)> {
    if !is_stream_id(id) {
        return Err((NO_SUCH_LINE, None));
    }
    let Some(emoji) = reactions::shaped(emoji) else {
        return Err((reactions::NOT_A_REACTION, None));
    };
    if who.is_none() {
        match identify(s, at, headers).await {
            Ok(w) => *who = Some(w),
            Err(Unknown::Reader) => return Err((reactions::LOG_IN, None)),
            Err(Unknown::Busy) => return Err(("chat is busy, try again", None)),
        }
    }
    let Some(w) = who.as_ref() else { return Err(("chat is busy, try again", None)) };
    if let Err(wait) = s.reacts.take(w.user_id, at).await {
        return Err((SLOW_DOWN, Some((wait.as_secs_f64() * 1000.0).ceil() as u64)));
    }
    react(s, room, server, w, id, &emoji, on).await.map_err(|why| (why, None))
}

pub(crate) async fn react(s: &ChatState, room: &str, server: &str, w: &Who, id: &str, emoji: &str, on: bool) -> Result<(), &'static str> {
    let Ok(id) = history::stream_id(id) else { return Err(NO_SUCH_LINE) };
    let id = id.as_str();
    let user = w.user_id;
    let channel = room.strip_prefix(server).and_then(|rest| rest.strip_prefix('/')).unwrap_or("");
    let standing: Result<Option<(bool, Option<Uuid>)>, sqlx::Error> = sqlx::query_as(
        "SELECT EXISTS (SELECT 1 FROM timeouts t WHERE t.group_name = $2 AND t.user_id = $1 AND t.until > now()),
                (SELECT c.uid FROM channels c WHERE c.server = $2 AND c.name = $3)
         FROM memberships m WHERE m.user_id = $1 AND m.group_name = $2",
    )
    .bind(user)
    .bind(server)
    .bind(channel)
    .fetch_optional(&s.db)
    .await;
    let channel_uid = match standing {
        Ok(Some((false, Some(uid)))) => uid,
        Ok(Some((false, None))) => return Err("chat is busy, try again"),
        Ok(Some((true, _))) => return Err(TIMED_OUT),
        Ok(None) => return Err("join the group first"),
        Err(e) => {
            log::warn!("{room}: membership: {e}");
            return Err("chat is busy, try again");
        }
    };
    if on {
        match reactions::may_put(&s.db, user, emoji, Some(server)).await {
            Ok(true) => {}
            Ok(false) => return Err(reactions::NOT_YOURS),
            Err(e) => {
                log::warn!("{room}: reaction emote: {e}");
                return Err("chat is busy, try again");
            }
        }
    }
    let Held { mut tx, room, key, slot, .. } = match hold(&s.db, channel_uid).await {
        Ok(Some(held)) => held,
        Ok(None) => return Err("chat is busy, try again"),
        Err(e) => {
            log::warn!("{room}: channel: {}", e.message());
            return Err("chat is busy, try again");
        }
    };
    let room = room.as_str();
    if on {
        match history::line_at(&mut *tx, &mut s.redis.clone(), room, id).await {
            Ok(Some(_)) => {}
            Ok(None) => return Err(NO_SUCH_LINE),
            Err(_) => return Err("chat is busy, try again"),
        }
    }
    let set = match reactions::set_line_in(&mut tx, &key, id, user, emoji, on).await {
        Ok(set) => tx.commit().await.map(|()| set),
        Err(e) => Err(e),
    };
    drop(slot);
    match set {
        Ok(reactions::Set::Changed) => {
            if on {
                crate::trending::bump(&s.redis, server, crate::trending::Event::Reaction);
            }
        }
        Ok(reactions::Set::Same) => return Ok(()),
        Ok(reactions::Set::TooMany) => return Err(reactions::TOO_MANY),
        Err(e) => {
            log::warn!("{room}: reaction: {e}");
            return Err("chat is busy, try again");
        }
    }
    let key = react_key(room);
    let fields = [("l", id), ("e", emoji), ("w", w.from.as_str()), ("on", if on { "1" } else { "0" })];
    let added: Result<(Option<String>, bool), _> = redis::pipe()
        .atomic()
        .xadd_maxlen(&key, StreamMaxlen::Approx(KEEP_REACTS), "*", &fields)
        .expire(&key, ROOM_TTL_SECS)
        .query_async(&mut s.redis.clone())
        .await;
    if let Err(e) = added {
        log::warn!("{room}: reaction xadd: {e}");
    }
    Ok(())
}

const NOTIFY_LIMIT: Duration = crate::notify::CHAT_ROWS_LIMIT.saturating_add(Duration::from_secs(2));

fn notify_line(s: &ChatState, room: &str, line: crate::notify::Line, actor: Uuid, text: &str, mentions: Vec<String>) {
    let db = s.db.clone();
    let redis = s.redis.clone();
    let admins = s.admins.clone();
    let room = room.to_owned();
    let text = text.to_owned();
    tokio::spawn(async move {
        let told = if mentions.is_empty() {
            Vec::new()
        } else {
            match tokio::time::timeout(NOTIFY_LIMIT, crate::notify::mentioned(&db, &redis, &line, actor, &text, &mentions, &admins)).await {
                Ok(told) => told,
                Err(_) => {
                    log::warn!("{room}: the mention rows for a line timed out");
                    Vec::new()
                }
            }
        };
        if tokio::time::timeout(NOTIFY_LIMIT, crate::notify::channel_line(&db, &redis, &line, actor, &text, &admins, &told)).await.is_err() {
            log::warn!("{room}: the inbox rows for a line timed out");
        }
    });
}

type Tagged = (Arc<str>, Result<Event, u64>);

struct Followed {
    channel: Arc<str>,
    task: tokio::task::JoinHandle<()>,
    _lease: Lease,
}

impl Drop for Followed {
    fn drop(&mut self) {
        self.task.abort();
    }
}

fn follows(joined: &[Followed], channel: &str) -> bool {
    joined.iter().any(|f| f.channel.as_ref() == channel)
}

async fn server_gone(s: &ChatState, pass: &mut Pass, server: &str, who: &Option<Who>, joined: &mut Vec<Followed>) -> bool {
    let person = (viewer_of(who), s.is_admin(who.as_ref()));
    pass.is(person);
    for (_, seen) in pass.news() {
        if joined.iter().all(|f| seen.contains(f.channel.as_ref())) {
            continue;
        }
        match crate::groups::visible_text_channels(&s.db, server, person.0, person.1).await {
            Ok(channels) => {
                joined.retain(|f| channels.iter().any(|c| c == f.channel.as_ref()));
                if channels.is_empty() && server_of(&s.db, server).await.is_err_and(|e| e.status() == axum::http::StatusCode::NOT_FOUND) {
                    return true;
                }
            }
            Err(e) => {
                log::warn!("{server}: cannot list the channels: {e}");
                pass.ask_again(server);
            }
        }
    }
    false
}

async fn follow(s: &ChatState, server: &str, channel: &str, ip: &str, tx: &mpsc::Sender<Tagged>, joined: &mut Vec<Followed>) -> bool {
    if follows(joined, channel) {
        return true;
    }
    let Some(Joined { mut rx, lease }) = s.join(&format!("{server}/{channel}"), ip).await else { return false };
    let channel: Arc<str> = channel.into();
    let tag = channel.clone();
    let tx = tx.clone();
    let task = tokio::spawn(async move {
        loop {
            let event = tokio::select! {
                _ = tx.closed() => return,
                event = rx.recv() => match event {
                    Ok(event) => Ok(event),
                    Err(broadcast::error::RecvError::Lagged(n)) => Err(n),
                    Err(broadcast::error::RecvError::Closed) => return,
                },
            };
            if tx.send((tag.clone(), event)).await.is_err() {
                return;
            }
        }
    });
    joined.push(Followed { channel, task, _lease: lease });
    true
}

pub(crate) fn is_stream_id(id: &str) -> bool {
    let mut parts = id.split('-');
    let (Some(ms), Some(seq), None) = (parts.next(), parts.next(), parts.next()) else { return false };
    !ms.is_empty() && !seq.is_empty() && ms.bytes().all(|b| b.is_ascii_digit()) && seq.bytes().all(|b| b.is_ascii_digit())
}

pub(crate) async fn after(s: &ChatState, room: &str, id: &str, viewer: Option<Uuid>) -> Vec<Line> {
    let mut r = s.redis.clone();
    let reply: Result<StreamRangeReply, _> = r.xrange_count(room_key(room), format!("({id}"), "+", FILL_LIMIT).await;
    let lines = match reply {
        Ok(reply) => lines_from(&mut r, room, reply.ids).await,
        Err(e) => Err(e),
    };
    match lines {
        Ok(mut lines) => {
            with_faces(&s.db, &mut lines).await;
            reactions::with_reactions(&s.db, viewer, lines.iter_mut().map(|l| (room, l))).await;
            crate::unfurl::with_embeds(&s.db, lines.iter_mut().map(|l| (room, l))).await;
            lines
        }
        Err(e) => {
            log::warn!("{room}: xrange: {e}");
            Vec::new()
        }
    }
}

async fn handle_server(s: ChatState, server: String, ip: String, headers: HeaderMap, mut socket: WebSocket) {
    let name = format!("{server}/{EVERY_CHANNEL}");
    let Some(first) = first_text(&mut socket).await else { return };
    let Ok(In::Hello(_)) = serde_json::from_str::<In>(&first) else {
        let _ = send(&mut socket, &Out::Error { error: "say hello first" }).await;
        return;
    };
    let mut login = s.gateway.logins().hold(session_hash(&headers), None);
    let mut who = match identify(&s, &name, &headers).await {
        Ok(who) => Some(who),
        Err(Unknown::Reader) => {
            let _ = send(&mut socket, &Out::Error { error: LOG_IN }).await;
            return;
        }
        Err(Unknown::Busy) => None,
    };
    let shown = |who: &Option<Who>| match who {
        Some(w) => w.from.clone(),
        None => "somebody (database down, reading only)".to_owned(),
    };
    if who.is_some() {
        login.belongs_to(viewer_of(&who));
    }

    let mut pass = s.gateway.access().pass((viewer_of(&who), s.is_admin(who.as_ref())));
    pass.follow(&server);
    let channels: Vec<String> = match crate::groups::visible_text_channels(&s.db, &server, who.as_ref().map(|w| w.user_id), s.is_admin(who.as_ref())).await {
        Ok(channels) => channels,
        Err(e) => {
            log::warn!("{name}: cannot list the channels: {e}");
            let _ = send(&mut socket, &Out::Error { error: "chat is busy, try again" }).await;
            return;
        }
    };
    let (tx, mut rx) = mpsc::channel::<Tagged>(crate::rt::OUT_QUEUE);
    let mut joined: Vec<Followed> = Vec::new();
    for channel in &channels {
        if !follow(&s, &server, channel, &ip, &tx, &mut joined).await {
            let _ = send(&mut socket, &Out::Error { error: "too many tabs" }).await;
            return;
        }
    }
    log::info!("{name}: {} joined, {} channels", shown(&who), joined.len());

    let mut last_seen: HashMap<Arc<str>, (u64, u64)> = HashMap::new();
    let mut beat = Heartbeat::standard();
    let mut shutdown = s.shutdown.clone();
    let mut vpn = crate::vpn::Once::default();
    let mut gone = false;
    loop {
        if login.over() {
            close_for_login(&mut socket).await;
            break;
        }
        gone = gone || server_gone(&s, &mut pass, &server, &who, &mut joined).await;
        if gone {
            let _ = send(&mut socket, &Out::Error { error: "not a server" }).await;
            break;
        }
        tokio::select! {
            _ = pass.rung() => {}
            _ = login.rung() => {}
            tagged = rx.recv() => match tagged {
                Some((channel, _)) if !joined.iter().any(|f| Arc::ptr_eq(&f.channel, &channel)) => {}
                Some((channel, Ok(Event::Line(line, ..)))) => {
                    let id = id_parts(&line.id);
                    if last_seen.get(&channel).is_some_and(|seen| id <= *seen) { continue; }
                    last_seen.insert(channel.clone(), id);
                    if send(&mut socket, &Out::ChannelMessage { channel: &channel, line: &line }).await.is_err() { break; }
                }
                Some((channel, Ok(Event::Count(count, _)))) => {
                    if send(&mut socket, &Out::ChannelCount { channel: &channel, count }).await.is_err() { break; }
                }
                Some((channel, Ok(Event::React(react, ..)))) => {
                    if send(&mut socket, &Out::ChannelReact { channel: &channel, react: &react }).await.is_err() { break; }
                }
                Some((channel, Ok(Event::Delete(id, ..)))) => {
                    if send(&mut socket, &Out::ChannelDelete { channel: &channel, id: &id }).await.is_err() { break; }
                }
                Some((channel, Ok(Event::Embed(update, ..)))) => {
                    if send(&mut socket, &Out::ChannelEmbed { channel: &channel, update: &update }).await.is_err() { break; }
                }
                Some((_, Err(n))) => {
                    let missed = format!("missed {n} lines");
                    if send(&mut socket, &Out::Error { error: &missed }).await.is_err() { break; }
                }
                None => break,
            },
            b = beat.next() => {
                if b == Beat::Silent {
                    log::info!("{name}: {} went silent, dropping", shown(&who));
                    break;
                }
                if !ping(&mut socket).await { break; }
            }
            _ = shutdown.changed() => {
                let goodbye = Message::Close(Some(CloseFrame { code: 1001, reason: "draining".into() }));
                let _ = tokio::time::timeout(SEND_TIMEOUT, socket.send(goodbye)).await;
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
                match serde_json::from_str::<In>(&text) {
                    Ok(In::Since { since }) => {
                        for (channel, id) in since {
                            let Some(channel) = joined.iter().map(|f| &f.channel).find(|c| c.as_ref() == channel).cloned() else { continue };
                            if !is_stream_id(&id) { continue; }
                            let floor = id_parts(&id);
                            if last_seen.get(&channel).is_some_and(|seen| *seen >= floor) { continue; }
                            last_seen.insert(channel.clone(), floor);
                            let room = format!("{server}/{channel}");
                            let mut failed = false;
                            for line in after(&s, &room, &id, viewer_of(&who)).await {
                                let id = id_parts(&line.id);
                                if last_seen.get(&channel).is_some_and(|seen| id <= *seen) { continue; }
                                gone = server_gone(&s, &mut pass, &server, &who, &mut joined).await;
                                if gone || login.over() || !follows(&joined, &channel) { break; }
                                last_seen.insert(channel.clone(), id);
                                if send(&mut socket, &Out::ChannelMessage { channel: &channel, line: &line }).await.is_err() { failed = true; break; }
                            }
                            if failed || gone || login.over() { break; }
                        }
                    }
                    Ok(In::Join { channel }) => {
                        let channel = channel.trim().to_lowercase();
                        if follows(&joined, &channel) { continue; }
                        if who.is_none() {
                            match identify(&s, &name, &headers).await {
                                Ok(w) => who = Some(w),
                                Err(Unknown::Reader) => {
                                    let _ = send(&mut socket, &Out::Error { error: LOG_IN }).await;
                                    continue;
                                }
                                Err(Unknown::Busy) => {
                                    let _ = send(&mut socket, &Out::Error { error: "chat is busy, try again" }).await;
                                    continue;
                                }
                            }
                        }
                        let Some(user) = who.as_ref().map(|w| w.user_id) else { continue };
                        if let Err(wait) = s.limiter.take(user, &name).await {
                            let _ = send(&mut socket, &slow(wait)).await;
                            continue;
                        }
                        let user = Some(user);
                        let seen = crate::groups::channel_names(&server, &channel).is_ok()
                            && crate::groups::may_see_text(&s.db, &server, &channel, user, s.is_admin(who.as_ref())).await.unwrap_or(false);
                        if seen && !follow(&s, &server, &channel, &ip, &tx, &mut joined).await {
                            let _ = send(&mut socket, &Out::Error { error: "too many tabs" }).await;
                        }
                    }
                    Ok(In::React { id, emoji, on, channel }) => {
                        let Some(channel) = channel.map(|c| c.trim().to_lowercase()).filter(|c| follows(&joined, c)) else {
                            let _ = send(&mut socket, &Out::ReactRefused { error: "say which channel", react: &id, wait: None }).await;
                            continue;
                        };
                        let room = format!("{server}/{channel}");
                        let reacted = on_react(&s, &name, &room, &server, &mut who, &headers, (&id, &emoji, on)).await;
                        if let Err((error, wait)) = reacted {
                            let _ = send(&mut socket, &Out::ReactRefused { error, react: &id, wait }).await;
                        }
                    }
                    Ok(In::Say { text, image, images, video, audio, channel, reply }) => {
                        let Some(channel) = channel.map(|c| c.trim().to_lowercase()).filter(|c| follows(&joined, c)) else {
                            let _ = send(&mut socket, &Out::Error { error: "say which channel" }).await;
                            continue;
                        };
                        let (text, images, video, audio) = match parse_say(text, image, images, video, audio) {
                            Ok(Some(say)) => say,
                            Ok(None) => continue,
                            Err(why) => {
                                let _ = send(&mut socket, &Out::Error { error: why }).await;
                                continue;
                            }
                        };
                        if who.is_none() {
                            match identify(&s, &name, &headers).await {
                                Ok(w) => {
                                    who = Some(w);
                                    log::info!("{name}: the reader is {}", shown(&who));
                                }
                                Err(Unknown::Reader) => {
                                    let _ = send(&mut socket, &Out::Error { error: LOG_IN }).await;
                                    break;
                                }
                                Err(Unknown::Busy) => {
                                    let _ = send(&mut socket, &Out::Error { error: "chat is busy, try again" }).await;
                                    continue;
                                }
                            }
                        }
                        let Some(w) = who.as_ref() else { continue };
                        if let Err(wait) = s.limiter.take(w.user_id, &name).await {
                            let _ = send(&mut socket, &slow(wait)).await;
                            continue;
                        }
                        if vpn.check(&s, Some(w.user_id), &ip, VPN_GROUP_ROUTE, Some(&server)).await.blocked() {
                            let _ = send(&mut socket, &VPN_FRAME).await;
                            continue;
                        }
                        let room = format!("{server}/{channel}");
                        if let Err(why) = accept(&s, &room, &server, w, &text, &images, (video.as_deref(), audio.as_deref()), reply.as_deref(), None, &Saved::default()).await {
                            let _ = send(&mut socket, &why.frame()).await;
                            continue;
                        }
                        crate::ip_bans::seen(&s.db, &s.redis, w.user_id, &ip);
                    }
                    _ => {}
                }
            }
        }
    }

    log::info!("{name}: {} left", shown(&who));
}

#[allow(clippy::too_many_arguments)]
fn remember(s: &ChatState, (room, channel): (&str, Uuid), id: &str, w: &Who, text: &str, images: &[String], (video, audio): (Option<&str>, Option<&str>), reply: Option<Reply>, mentions: Vec<String>) {
    let db = s.db.clone();
    let redis = s.redis.clone();
    let room = room.to_owned();
    let id = id.to_owned();
    let speaker = w.from.clone();
    let user_id = w.user_id;
    let text = text.to_owned();
    let image = if images.is_empty() { None } else { Some(images.join(",")) };
    let video = video.map(str::to_owned);
    let audio = audio.map(str::to_owned);
    let groups = w.groups.clone();
    let held = PendingInsert::hold();
    tokio::spawn(async move {
        let _held = held;
        let (db, redis, room, id, speaker, text) = (&db, &redis, &room, &id, &speaker, &text);
        let (image, video, audio, groups, reply, mentions) = (&image, &video, &audio, &groups, &reply, &mentions);
        let insert = || async move {
            let crate::set_aside::Begun { mut tx, key, .. } = crate::set_aside::begin_in(db, room, channel).await?;
            if let Some(reply) = reply {
                reactions::lock_line(&mut tx, &format!("{key} {}", reply.id())).await?;
            }
            reactions::lock_line(&mut tx, &format!("{key} {id}")).await?;
            if was_deleted(redis, channel, id).await? {
                return Ok(());
            }
            let reply = &match reply {
                Some(reply) if was_deleted(redis, channel, reply.id()).await? => Some(Reply::gone(reply.id())),
                reply => reply.clone(),
            };
            history::store(&mut *tx, &key, id, (speaker, Some(user_id)), text, image.as_deref(), (video.as_deref(), audio.as_deref()), true, groups, reply.as_ref(), mentions).await?;
            Ok(tx.commit().await?)
        };
        crate::saved_lines::save_with_tries(room, id, insert).await;
    });
}

impl ChatState {
    pub(crate) async fn join(&self, name: &str, ip: &str) -> Option<Joined> {
        self.join_as(name, ip, false).await
    }

    pub(crate) async fn join_as(&self, name: &str, ip: &str, peek: bool) -> Option<Joined> {
        let (start, react_start) = if self.rooms.has(name) {
            (None, None)
        } else {
            (last_id(&mut self.redis.clone(), &room_key(name)).await, last_id(&mut self.redis.clone(), &react_key(name)).await)
        };
        let client = self.client.clone();
        let rooms = self.rooms.clone();
        self.rooms.enter_as(name, ip, peek, |tx| {
            tokio::spawn(reader(client, rooms, name.to_owned(), start, react_start, tx));
        })
    }
}

async fn last_id<C: AsyncCommands>(r: &mut C, key: &str) -> Option<String> {
    let reply: StreamRangeReply = r.xrevrange_count(key, "+", "-", 1).await.ok()?;
    Some(reply.ids.first().map(|id| id.id.clone()).unwrap_or_else(|| "0-0".to_owned()))
}

async fn reader(client: redis::Client, rooms: Rooms, name: String, start: Option<String>, react_start: Option<String>, tx: broadcast::Sender<Event>) {
    let key = crate::slots::key(&room_key(&name)).into_owned();
    let rkey = crate::slots::key(&react_key(&name)).into_owned();
    let gkey = crate::slots::key(&gone_key(&name)).into_owned();
    let topic = crate::rt::chat_topic(&name);
    let config = crate::socket::blocking_config(READ_BLOCK_MS);
    let mut con = loop {
        match client.get_multiplexed_async_connection_with_config(&config).await {
            Ok(con) => break con,
            Err(e) => {
                log::warn!("{name}: reader cannot reach redis: {e}");
                tokio::time::sleep(Duration::from_secs(1)).await;
                if tx.receiver_count() == 0 {
                    log::info!("{name}: room empty, reader done");
                    return;
                }
            }
        }
    };
    let mut last = match start {
        Some(id) => id,
        None => last_id(&mut con, &key).await.unwrap_or_else(|| "0-0".to_owned()),
    };
    let mut rlast = match react_start {
        Some(id) => id,
        None => last_id(&mut con, &rkey).await.unwrap_or_else(|| "0-0".to_owned()),
    };
    let options = StreamReadOptions::default().block(READ_BLOCK_MS).count(100);
    while tx.receiver_count() > 0 {
        let reply: Option<StreamReadReply> = match con.xread_options(&[&key, &rkey], &[&last, &rlast], &options).await {
            Ok(reply) => reply,
            Err(e) => {
                log::warn!("{name}: xread: {e}");
                tokio::time::sleep(Duration::from_secs(1)).await;
                if let Ok(fresh) = client.get_multiplexed_async_connection_with_config(&config).await {
                    con = fresh;
                }
                continue;
            }
        };
        let Some(reply) = reply else { continue };
        let quoted = reply.keys.iter().filter(|stream| stream.key == key).flat_map(|stream| &stream.ids).filter_map(quoted_in).collect();
        let gone = match gone_of(&mut con, &[(gkey.as_str(), quoted)]).await {
            Ok(gone) => gone,
            Err(e) => {
                log::warn!("{name}: cannot tell which quoted lines are deleted: {e}");
                tokio::time::sleep(Duration::from_secs(1)).await;
                if let Ok(fresh) = client.get_multiplexed_async_connection_with_config(&config).await {
                    con = fresh;
                }
                continue;
            }
        };
        for stream in reply.keys {
            let reactions = stream.key == rkey;
            for entry in stream.ids {
                if reactions {
                    rlast = entry.id.clone();
                    if let Some(id) = entry.get::<String>("del") {
                        let _ = tx.send(Event::delete(&id, &topic));
                    } else if let Some(id) = entry.get::<String>("emb") {
                        let embed = crate::unfurl::parse_stored(entry.get::<String>("e").as_deref());
                        let _ = tx.send(Event::embed(EmbedUpdate { id, embed }, &topic));
                    } else if let Some(said) = entry.get::<String>(crate::channel_count::FIELD) {
                        rooms.heard(&name, &said);
                    } else if let Some(react) = react_from(&entry) {
                        let _ = tx.send(Event::react(react, &topic));
                    }
                    continue;
                }
                last = entry.id.clone();
                if let Some(mut line) = line_from(entry) {
                    unquote(&mut line, &gone[0]);
                    let _ = tx.send(Event::line(line, &topic));
                }
            }
        }
    }
    log::info!("{name}: room empty, reader done");
}

pub(crate) fn viewer_of(who: &Option<Who>) -> Option<Uuid> {
    who.as_ref().map(|w| w.user_id)
}

pub(crate) async fn latest(s: &ChatState, name: &str) -> Result<Vec<Line>, redis::RedisError> {
    let mut r = s.redis.clone();
    let reply: StreamRangeReply = r.xrevrange_count(room_key(name), "+", "-", HISTORY_LINES).await?;
    let mut lines = lines_from(&mut r, name, reply.ids).await?;
    lines.reverse();
    with_faces(&s.db, &mut lines).await;
    Ok(lines)
}

pub(crate) async fn newest_in_redis(redis: &Redis, room: &str, count: usize) -> Result<Vec<Line>, redis::RedisError> {
    let reply: StreamRangeReply = redis.clone().xrevrange_count(room_key(room), "+", "-", count).await?;
    Ok(reply.ids.into_iter().filter_map(line_from).collect())
}

pub(crate) const MAX_IMAGES: usize = 10;

pub(crate) fn picture_ids(image: Option<String>, images: Vec<String>) -> Result<Vec<String>, &'static str> {
    let raw = if images.is_empty() { image.into_iter().collect::<Vec<_>>() } else { images };
    if raw.len() > MAX_IMAGES {
        return Err("too many pictures");
    }
    let mut out = Vec::new();
    for raw in raw {
        let Ok(id) = Uuid::parse_str(raw.trim()) else { return Err("bad picture") };
        let id = id.to_string();
        if !out.contains(&id) {
            out.push(id);
        }
    }
    Ok(out)
}

async fn pictures_exist(db: &sqlx::PgPool, name: &str, ids: &[String], who: Option<Uuid>) -> Result<(), &'static str> {
    for id in ids {
        match crate::media::check(db, crate::media::Kind::Image, id, who).await {
            Ok(Ok(())) => {}
            Ok(Err(crate::media::Refusal::Missing)) => return Err("no such picture"),
            Ok(Err(crate::media::Refusal::NotYours)) => return Err(NOT_YOUR_PICTURE),
            Err(e) => {
                log::warn!("{name}: picture: {e}");
                return Err("chat is busy, try again");
            }
        }
    }
    Ok(())
}

async fn pictures_allowed(db: &sqlx::PgPool, name: &str, server: &str, ids: &[String], video: Option<&Video>) -> Result<(), &'static str> {
    use crate::moderate::{group_place, may_post};
    let mut all: Vec<&str> = ids.iter().map(String::as_str).collect();
    if let Some(video) = video {
        all.push(&video.poster);
    }
    if all.is_empty() {
        return Ok(());
    }
    let verdict = match group_place(db, server).await {
        Ok(place) => may_post(db, &all, place).await,
        Err(e) => Err(e),
    };
    match verdict {
        Ok(verdict) => verdict,
        Err(e) => {
            log::warn!("{name}: picture verdicts: {e}");
            Err("chat is busy, try again")
        }
    }
}

pub(crate) fn split_pictures(raw: Option<String>) -> Vec<String> {
    let Some(raw) = raw.filter(|s| !s.is_empty()) else { return Vec::new() };
    raw.split(',').map(|part| part.trim().to_string()).filter(|part| !part.is_empty()).collect()
}

fn quoted_in(entry: &StreamId) -> Option<String> {
    match serde_json::from_str(&entry.get::<String>("r")?).ok()? {
        Reply::Said(quote) => Some(quote.id),
        Reply::Gone { .. } => None,
    }
}

async fn gone_of(redis: &mut impl AsyncCommands, asked: &[(&str, Vec<String>)]) -> Result<Vec<HashSet<String>>, redis::RedisError> {
    let mut pipe = redis::pipe();
    for (key, ids) in asked.iter().filter(|(_, ids)| !ids.is_empty()) {
        pipe.zscore_multiple(key, ids);
    }
    if pipe.is_empty() {
        return Ok(vec![HashSet::new(); asked.len()]);
    }
    let mut scores = pipe.query_async::<Vec<Vec<Option<f64>>>>(redis).await?.into_iter();
    let found = |ids: &Vec<String>| {
        let scores = if ids.is_empty() { Vec::new() } else { scores.next().unwrap_or_default() };
        ids.iter().zip(scores).filter(|(_, score)| score.is_some()).map(|(id, _)| id.clone()).collect()
    };
    Ok(asked.iter().map(|(_, ids)| ids).map(found).collect())
}

fn unquote(line: &mut Line, gone: &HashSet<String>) {
    if let Some(reply) = &mut line.reply {
        if gone.contains(reply.id()) {
            *reply = Reply::gone(reply.id());
        }
    }
}

pub(crate) async fn pages_from(redis: &mut Redis, pages: Vec<(&str, Vec<StreamId>)>) -> Result<Vec<Vec<Line>>, redis::RedisError> {
    let keys: Vec<String> = pages.iter().map(|(room, _)| gone_key(room)).collect();
    let asked: Vec<(&str, Vec<String>)> = keys.iter().zip(&pages).map(|(key, (_, entries))| (key.as_str(), entries.iter().filter_map(quoted_in).collect())).collect();
    let gone = gone_of(redis, &asked).await?;
    let lines = pages.into_iter().zip(gone).map(|((_, entries), gone)| {
        let mut lines: Vec<Line> = entries.into_iter().filter_map(line_from).collect();
        lines.iter_mut().for_each(|line| unquote(line, &gone));
        lines
    });
    Ok(lines.collect())
}

pub(crate) async fn lines_from(redis: &mut Redis, room: &str, entries: Vec<StreamId>) -> Result<Vec<Line>, redis::RedisError> {
    Ok(pages_from(redis, vec![(room, entries)]).await?.pop().unwrap_or_default())
}

fn line_from(entry: StreamId) -> Option<Line> {
    let from: String = entry.get("from")?;
    let text: String = entry.get("text")?;
    let verified: String = entry.get("v").unwrap_or_else(|| "0".to_owned());
    let groups: Vec<Badge> = entry.get::<String>("g").and_then(|g| serde_json::from_str(&g).ok()).unwrap_or_default();
    let avatar: Option<i64> = entry.get::<String>("a").and_then(|a| a.parse().ok());
    let user_id: Option<Uuid> = entry.get::<String>("uid").and_then(|u| Uuid::parse_str(&u).ok());
    let oauth_verified = entry.get::<String>("o").as_deref() == Some("1");
    let has_page = entry.get::<String>("page").map(|v| v == "1");
    let images = {
        let mut images = split_pictures(entry.get::<String>("img"));
        for part in split_pictures(entry.get::<String>("imgs")) {
            if !images.iter().any(|id| id == &part) {
                images.push(part);
            }
        }
        images
    };
    let image = images.first().cloned();
    let sizes = sizes_from(entry.get::<String>("dim"));
    let video = Video::parse(entry.get::<String>("vid").as_deref());
    let audio = Audio::parse(entry.get::<String>("aud").as_deref());
    let reply: Option<Reply> = entry.get::<String>("r").and_then(|r| serde_json::from_str(&r).ok());
    let mentions = crate::mentions::from_field(entry.get::<String>("m"));
    Some(Line {
        at: id_parts(&entry.id).0,
        id: entry.id,
        from,
        text,
        verified: verified == "1",
        groups,
        avatar,
        oauth_verified,
        has_page,
        user_id,
        image,
        sizes: images.iter().filter_map(|id| sizes.get(id).map(|size| (id.clone(), *size))).collect(),
        images,
        video,
        audio,
        reply,
        mentions,
        reactions: Vec::new(),
        embed: None,
    })
}

pub(crate) fn room_key(name: &str) -> String {
    format!("chat:{name}")
}

pub(crate) async fn in_stream(redis: &mut Redis, room: &str, id: &str) -> Result<bool, redis::RedisError> {
    let found: StreamRangeReply = redis.xrange_count(room_key(room), id, id, 1).await?;
    Ok(!found.ids.is_empty())
}

pub(crate) fn react_key(name: &str) -> String {
    format!("chatr:{name}")
}

pub(crate) fn gone_key(name: &str) -> String {
    format!("chatg:{name}")
}

const KEEP_REACTS: usize = 200;

fn react_from(entry: &StreamId) -> Option<React> {
    let id: String = entry.get("l")?;
    let emoji: String = entry.get("e")?;
    let who: String = entry.get("w")?;
    let on: String = entry.get("on")?;
    Some(React { id, emoji, who, on: on == "1" })
}

const MAX_COMBINING: usize = 4;

pub(crate) fn clean_text(raw: &str) -> String {
    scrub(raw, 2, false).trim().to_owned()
}

const MAX_LINE_BREAKS: usize = 3;

pub(crate) fn clean_lines(raw: &str) -> String {
    let text = scrub(raw, MAX_LINE_BREAKS, true);
    let mut start = 0;
    for (i, c) in text.char_indices() {
        if c == '\n' {
            start = i + 1;
        } else if !c.is_whitespace() {
            break;
        }
    }
    let kept = text[start..].trim_end();
    if kept.contains('\n') {
        kept.to_owned()
    } else {
        kept.trim_start().to_owned()
    }
}

fn scrub(raw: &str, max_breaks: usize, tabs: bool) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut newlines = 0;
    let mut marks = 0;
    for c in raw.chars() {
        if c == '\n' {
            newlines += 1;
            if newlines > max_breaks {
                continue;
            }
        } else if (c.is_control() && !(tabs && c == '\t')) || is_invisible(c) {
            continue;
        } else if !c.is_whitespace() {
            newlines = 0;
        }
        if is_combining(c) {
            marks += 1;
            if marks > MAX_COMBINING {
                continue;
            }
        } else {
            marks = 0;
        }
        out.push(c);
    }
    out
}

fn is_invisible(c: char) -> bool {
    matches!(
        c,
        '\u{00AD}' | '\u{200B}' | '\u{200E}' | '\u{200F}' | '\u{202A}'..='\u{202E}' | '\u{2060}'..='\u{2064}' | '\u{2066}'..='\u{2069}' | '\u{FEFF}'
    )
}

fn is_combining(c: char) -> bool {
    matches!(c, '\u{0300}'..='\u{036F}' | '\u{1AB0}'..='\u{1AFF}' | '\u{1DC0}'..='\u{1DFF}' | '\u{20D0}'..='\u{20FF}' | '\u{FE20}'..='\u{FE2F}')
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_owner_and_a_bypass_role_skip_the_filter() {
        assert!(filter_skips(true, false), "the owner");
        assert!(filter_skips(false, true), "a role that bypasses the filter");
        assert!(filter_skips(true, true));
        assert!(!filter_skips(false, false), "everyone else, kick, ban and site admins included");
    }

    #[test]
    fn the_drain_waits_for_history_inserts_in_flight() {
        let before = pending_inserts();
        let a = PendingInsert::hold();
        let b = PendingInsert::hold();
        assert!(pending_inserts() >= before + 2);
        drop(a);
        drop(b);
        assert!(pending_inserts() < before + 2, "a finished insert no longer holds the drain");
    }

    #[test]
    fn a_channel_sits_beside_the_history_routes() {
        let _ = Router::<ChatState>::new()
            .route("/chat/{server}/{channel}", get(|| async { "channel" }))
            .merge(history::routes());
    }

    #[test]
    fn a_server_sockets_line_carries_its_channel() {
        let line = Line {
            id: "1729000000000-0".into(),
            from: "bob".into(),
            text: "hi".into(),
            verified: true,
            groups: Vec::new(),
            avatar: None,
            oauth_verified: false,
            has_page: None,
            user_id: Some(Uuid::nil()),
            at: 1729000000000,
            image: None,
            images: Vec::new(),
            video: None,
            audio: None,
            reply: None,
            mentions: Vec::new(),
            reactions: Vec::new(),
            embed: None,
            sizes: Sizes::new(),
        };
        let text = serde_json::to_string(&Out::ChannelMessage { channel: "general", line: &line }).unwrap();
        let frame: serde_json::Value = serde_json::from_str(&text).unwrap();
        assert_eq!(frame["type"], "message");
        assert_eq!(frame["channel"], "general");
        assert_eq!(frame["id"], "1729000000000-0");
        assert_eq!(frame["from"], "bob");
        assert_eq!(frame["verified"], true);
        assert!(frame.get("user_id").is_none());
        assert_eq!(serde_json::to_string(&Out::ChannelCount { channel: "general", count: 3 }).unwrap(), r#"{"type":"count","channel":"general","count":3}"#);
        assert!(!crate::valid_name(EVERY_CHANNEL));
    }

    #[test]
    fn a_reply_carries_a_short_quote_of_its_line() {
        let long: String = "a".repeat(400);
        let line = Line {
            id: "1729000000000-0".into(),
            from: "ann".into(),
            text: long,
            verified: true,
            groups: Vec::new(),
            avatar: Some(1700000000),
            oauth_verified: false,
            has_page: None,
            user_id: Some(Uuid::nil()),
            at: 1729000000000,
            image: Some("6b1e0c3a-7c2d-4e5f-9a10-11b12c13d14e".into()),
            images: vec!["6b1e0c3a-7c2d-4e5f-9a10-11b12c13d14e".into()],
            video: None,
            audio: None,
            reply: None,
            mentions: Vec::new(),
            reactions: Vec::new(),
            embed: None,
            sizes: Sizes::new(),
        };
        let reply = Reply::of(&line);
        let Reply::Said(quote) = &reply else { panic!("words") };
        assert_eq!(quote.text.chars().count(), REPLY_QUOTE_CHARS);
        assert_eq!((quote.id.as_str(), quote.from.as_str(), quote.images, quote.avatar), ("1729000000000-0", "ann", 1, Some(1700000000)));
        let answer = Line { id: "1729000000001-0".into(), text: "yes".into(), reply: Some(reply.clone()), ..line.clone() };
        let frame: serde_json::Value = serde_json::to_value(&answer).unwrap();
        assert_eq!(frame["reply"]["id"], "1729000000000-0");
        assert_eq!(frame["reply"]["from"], "ann");
        let plain: serde_json::Value = serde_json::to_value(&line).unwrap();
        assert!(plain.get("reply").is_none(), "a line that answers nothing has no reply key");
        let back: Line = serde_json::from_value(frame).unwrap();
        assert_eq!(back.reply, Some(reply));
        let gone = serde_json::json!({ "id": "1729000000000-0", "gone": true });
        assert_eq!(serde_json::from_value::<Reply>(gone.clone()).unwrap(), Reply::gone("1729000000000-0"));
        assert_eq!(serde_json::to_value(Reply::gone("1729000000000-0")).unwrap(), gone);
        let old: Line = serde_json::from_str(r#"{"id":"1-0","from":"bob","text":"hi","verified":false,"groups":[],"avatar":null,"oauth_verified":false,"at":1}"#).unwrap();
        assert!(old.reply.is_none());
        match serde_json::from_str::<In>(r#"{"type":"say","text":"yes","reply":"1729000000000-0"}"#).unwrap() {
            In::Say { reply, .. } => assert_eq!(reply.as_deref(), Some("1729000000000-0")),
            _ => panic!("a say"),
        }
    }

    fn counts(rx: &mut broadcast::Receiver<Event>) -> Vec<usize> {
        let mut seen = Vec::new();
        while let Ok(event) = rx.try_recv() {
            if let Event::Count(n, _) = event {
                seen.push(n);
            }
        }
        seen
    }

    #[test]
    fn a_count_heard_from_other_instances_adds_to_this_ones() {
        let rooms = Rooms::new("me".into());
        let Joined { rx: mut watching, lease: _a } = rooms.enter("cats", "1.1.1.1", |_| {}).unwrap();
        assert_eq!(counts(&mut watching), vec![1]);
        rooms.heard("cats", "me=1,other-1=4,other-2=2");
        assert_eq!(rooms.count("cats"), 7);
        assert_eq!(rooms.local("cats"), 1, "local stays this instance's own");
        assert_eq!(counts(&mut watching), vec![7]);
        rooms.heard("cats", "me=9,other-1=4,other-2=2");
        assert!(counts(&mut watching).is_empty(), "this instance's own entry in the list changes nothing");
        let _b = rooms.enter("cats", "2.2.2.2", |_| {}).unwrap();
        assert_eq!(counts(&mut watching), vec![8], "a local join shows at once, on top of the others");
        rooms.heard("dogs", "other-1=4");
        assert_eq!(rooms.count("dogs"), 0, "a room this instance doesn't hold is not made");
        assert_eq!(locked(&rooms.0.dirty).len(), 1);
    }

    #[test]
    fn a_shared_bucket_decides_and_a_dead_redis_leaves_it_to_this_instance() {
        let mut asked = false;
        assert_eq!(decide(Some(0), || { asked = true; Err(Duration::from_secs(1)) }), Ok(()));
        assert!(!asked, "redis answered: the local bucket is not asked");
        assert_eq!(decide(Some(1500), || Ok(())), Err(Duration::from_millis(1500)));
        assert_eq!(decide(None, || Ok(())), Ok(()));
        assert_eq!(decide(None, || Err(Duration::from_secs(3))), Err(Duration::from_secs(3)));
    }

    #[test]
    fn a_bucket_is_one_per_kind_speaker_and_room() {
        let id = Uuid::nil();
        let other = Uuid::from_u128(1);
        let keys = [
            bucket_key("say", id, "cats"),
            bucket_key("react", id, "cats"),
            bucket_key("say", id, "dogs"),
            bucket_key("say", other, "cats"),
            bucket_key("say", id, "srv/general"),
        ];
        let distinct: HashSet<&String> = keys.iter().collect();
        assert_eq!(distinct.len(), keys.len(), "{keys:?}");
        assert!(keys.iter().all(|k| k.starts_with("chatbucket:")));
    }

    fn test_redis_url() -> String {
        std::env::var("REDIS_URL").unwrap_or_else(|_| "redis://127.0.0.1:6379/15".into())
    }

    #[tokio::test]
    #[ignore]
    async fn two_instances_share_one_bucket() {
        let redis = crate::connect_redis(&test_redis_url()).await;
        let room = format!("bucket-{}-{}", std::process::id(), rand::random::<u32>());
        let one = Limiter::new().sharing(redis.clone());
        let two = Limiter::new().sharing(redis.clone());
        let al = Uuid::from_u128(rand::random());
        assert_eq!(one.take(al, &room).await, Ok(()));
        assert_eq!(two.take(al, &room).await, Ok(()), "the second of the login tier's 3, on the other instance");
        assert_eq!(one.take(al, &room).await, Ok(()));
        let wait = one.take(al, &room).await.unwrap_err();
        assert!(wait > Duration::from_secs(3) && wait <= Duration::from_millis(3334), "{wait:?}");
        assert!(two.take(al, &room).await.is_err(), "the other instance has no fresh bucket of its own");
        assert_eq!(one.take(Uuid::from_u128(rand::random()), &room).await, Ok(()));
        assert_eq!(one.take(al, &format!("{room}-x")).await, Ok(()));
        let reacts = Limiter::for_reactions().sharing(redis.clone());
        for _ in 0..10 {
            assert_eq!(reacts.take(al, &room).await, Ok(()));
        }
        assert!(reacts.take(al, &room).await.is_err());
        let ttl: i64 = redis::cmd("PTTL").arg(bucket_key("say", al, &room)).query_async(&mut redis.clone()).await.unwrap();
        assert!(ttl > 0 && ttl <= 11_000, "a bucket is gone once it would be full again: {ttl}");
    }

    async fn settles(rooms: &[&Rooms], room: &str, want: usize) {
        let deadline = Instant::now() + Duration::from_secs(5);
        while rooms.iter().any(|r| r.count(room) != want) {
            assert!(Instant::now() < deadline, "counts {:?}, wanted {want}", rooms.iter().map(|r| r.count(room)).collect::<Vec<_>>());
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    }

    #[tokio::test]
    #[ignore]
    async fn two_instances_agree_on_a_rooms_count() {
        let url = test_redis_url();
        let redis = crate::connect_redis(&url).await;
        let client = redis::Client::open(url.as_str()).unwrap();
        let room = format!("count-{}-{}", std::process::id(), rand::random::<u32>());
        let start = last_id(&mut redis.clone(), &react_key(&room)).await;
        let a = Rooms::new("inst-a".into());
        let b = Rooms::new("inst-b".into());
        tokio::spawn(a.clone().keep_counts(redis.clone()));
        tokio::spawn(b.clone().keep_counts(redis.clone()));
        let join = |rooms: &Rooms, ip: &str| {
            let (client, mine, name, start) = (client.clone(), rooms.clone(), room.clone(), start.clone());
            rooms.enter(&room, ip, move |tx| {
                tokio::spawn(reader(client, mine, name, start.clone(), start, tx));
            }).unwrap()
        };
        let a1 = join(&a, "1.1.1.1");
        let a2 = join(&a, "2.2.2.2");
        let mut on_b = join(&b, "3.3.3.3");
        settles(&[&a, &b], &room, 3).await;
        let deadline = Instant::now() + Duration::from_secs(2);
        let mut told = Vec::new();
        while !told.contains(&3) && Instant::now() < deadline {
            told.extend(counts(&mut on_b.rx));
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        assert!(told.contains(&3), "b's socket was told the room's whole count: {told:?}");
        drop(a1);
        settles(&[&a, &b], &room, 2).await;

        let mut r = redis.clone();
        let (now, _): (i64, i64) = redis::cmd("TIME").query_async(&mut r).await.unwrap();
        let _: () = redis::cmd("HSET").arg(crate::channel_count::key(&room)).arg("h:ghost").arg(format!("4:{now}")).query_async(&mut r).await.unwrap();
        b.publish(&redis, true).await;
        settles(&[&a, &b], &room, 6).await;
        let stale = now - crate::channel_count::FRESH_SECS - 5;
        let _: () = redis::cmd("HSET").arg(crate::channel_count::key(&room)).arg("h:ghost").arg(format!("4:{stale}")).query_async(&mut r).await.unwrap();
        a.publish(&redis, true).await;
        settles(&[&a, &b], &room, 2).await;
        let ghost: Option<String> = redis::cmd("HGET").arg(crate::channel_count::key(&room)).arg("h:ghost").query_async(&mut r).await.unwrap();
        assert_eq!(ghost, None, "a stale instance is dropped from the hash");

        let peek = b.enter_as(&room, "4.4.4.4", true, |_| {});
        drop(on_b);
        settles(&[&a, &b], &room, 1).await;
        drop(peek);
        let c = Rooms::new("inst-c".into());
        tokio::spawn(c.clone().keep_counts(redis.clone()));
        let start = last_id(&mut redis.clone(), &react_key(&room)).await;
        let (client_c, mine_c, name_c) = (client.clone(), c.clone(), room.clone());
        let peek_c = c.enter_as(&room, "5.5.5.5", true, move |tx| {
            tokio::spawn(reader(client_c, mine_c, name_c, start.clone(), start, tx));
        });
        settles(&[&c], &room, 1).await;
        drop(peek_c);
        drop(a2);
        a.publish(&redis, false).await;
        b.publish(&redis, false).await;
        let left: bool = redis::cmd("EXISTS").arg(crate::channel_count::key(&room)).query_async(&mut r).await.unwrap();
        assert!(!left, "an empty room leaves no count behind");
    }

    #[test]
    fn a_room_counts_the_live_set_and_is_gone_when_its_last_lease_drops() {
        let rooms = Rooms::default();
        let mut opened = 0;
        let a = rooms.enter("cats", "1.1.1.1", |_| opened += 1).unwrap();
        let b = rooms.enter("cats", "2.2.2.2", |_| opened += 1).unwrap();
        assert_eq!(opened, 1, "one reader per room");
        assert_eq!(rooms.local("cats"), 2);
        let Joined { rx: mut watching, lease: kept } = a;
        assert_eq!(counts(&mut watching), vec![1, 2]);
        drop(b);
        assert_eq!(rooms.local("cats"), 1);
        assert_eq!(counts(&mut watching), vec![1]);
        drop(kept);
        assert!(rooms.is_empty());
        assert_eq!(rooms.local("cats"), 0);
    }

    #[test]
    fn a_leave_that_never_comes_is_still_a_leave() {
        let rooms = Rooms::default();
        {
            let _forgot = rooms.enter("cats", "1.1.1.1", |_| {}).unwrap();
        }
        assert!(rooms.is_empty(), "no explicit leave: the lease is the leave");
        let lease = rooms.enter("cats", "1.1.1.1", |_| {}).unwrap().lease;
        rooms.release("cats", lease.id);
        assert!(rooms.is_empty());
        let other = rooms.enter("cats", "1.1.1.1", |_| {}).unwrap();
        drop(lease);
        assert_eq!(rooms.local("cats"), 1, "a second release of one id takes nothing from somebody else");
        drop(other);
        assert!(rooms.is_empty());
    }

    #[tokio::test]
    async fn a_handler_that_panics_or_is_killed_mid_join_leaves_nothing_behind() {
        let rooms = Rooms::default();
        let mine = rooms.clone();
        let panicked = tokio::spawn(async move {
            let _joined = mine.enter("cats", "1.1.1.1", |_| {}).unwrap();
            tokio::task::yield_now().await;
            panic!("a handler fell over after the join");
        })
        .await;
        assert!(panicked.is_err());
        assert!(rooms.is_empty(), "a panic gives the room back");

        let mine = rooms.clone();
        let (joined, mut told) = tokio::sync::oneshot::channel();
        let killed = tokio::spawn(async move {
            let _joined = mine.enter("cats", "1.1.1.1", |_| {}).unwrap();
            let _ = joined.send(());
            std::future::pending::<()>().await;
        });
        (&mut told).await.unwrap();
        assert_eq!(rooms.local("cats"), 1);
        killed.abort();
        assert!(killed.await.unwrap_err().is_cancelled());
        assert!(rooms.is_empty(), "an aborted task gives the room back");
    }

    #[test]
    fn flapping_a_thousand_times_ends_where_it_started() {
        let rooms = Rooms::default();
        let stays = rooms.enter("cats", "9.9.9.9", |_| {}).unwrap();
        let mut opened = 0;
        for n in 0..1000 {
            let ip = format!("1.1.1.{}", n % 7);
            let a = rooms.enter("cats", &ip, |_| opened += 1).unwrap();
            let b = rooms.enter("dogs", &ip, |_| opened += 1).unwrap();
            assert_eq!(rooms.local("cats"), 2);
            if n % 2 == 0 {
                drop(a);
                drop(b);
            } else {
                drop(b);
                drop(a);
            }
        }
        assert_eq!(opened, 1000, "dogs is opened and closed each time, cats never again");
        assert_eq!(rooms.local("cats"), 1);
        assert_eq!(rooms.local("dogs"), 0);
        let Joined { rx: mut watching, lease } = stays;
        let seen = counts(&mut watching);
        assert!(seen.iter().all(|n| *n == 1 || *n == 2), "every count is the size of the set at the time");
        drop(lease);
        assert!(rooms.is_empty());
    }

    #[test]
    fn one_address_holds_at_most_its_tabs_in_a_room_counted_from_the_set() {
        let rooms = Rooms::default();
        let held: Vec<Joined> = (0..MAX_SOCKETS_PER_IP).map(|_| rooms.enter("cats", "1.1.1.1", |_| {}).unwrap()).collect();
        assert!(rooms.enter("cats", "1.1.1.1", |_| {}).is_none());
        assert!(rooms.enter("dogs", "1.1.1.1", |_| {}).is_some_and(|j| j.lease.id > 0));
        let other = rooms.enter("cats", "2.2.2.2", |_| {}).unwrap();
        drop(held);
        assert_eq!(rooms.local("cats"), 1);
        assert!(rooms.enter("cats", "1.1.1.1", |_| {}).is_some());
        drop(other);
        assert!(rooms.is_empty());
    }

    #[test]
    fn an_address_holds_at_most_its_chat_sockets() {
        let slots = IpSlots::new(MAX_CHAT_SOCKETS_PER_IP);
        let mut headers = HeaderMap::new();
        headers.insert("x-forwarded-for", "1.2.3.4, 10.0.0.1".parse().unwrap());
        let held: Vec<Option<IpSlot>> = (0..MAX_CHAT_SOCKETS_PER_IP).map(|_| socket_slot(&slots, &headers).ok().flatten()).collect();
        assert!(held.iter().all(Option::is_some));
        let refused = socket_slot(&slots, &headers).err().expect("one past the cap is refused");
        assert_eq!(refused.status(), axum::http::StatusCode::TOO_MANY_REQUESTS);
        assert!(matches!(socket_slot(&slots, &HeaderMap::new()), Ok(None)), "inside the network nothing is capped");
        drop(held);
        assert_eq!(slots.held("1.2.3.4"), 0);
    }

    #[test]
    fn a_since_id_is_a_stream_id() {
        assert!(is_stream_id("1729000000000-0"));
        assert!(is_stream_id("0-0"));
        assert!(!is_stream_id("garbage"));
        assert!(!is_stream_id("1-2-3"));
        assert!(!is_stream_id("-1"));
        assert!(!is_stream_id("1-"));
        assert!(!is_stream_id(""));
    }

    #[test]
    fn a_say_is_cleaned_before_it_costs() {
        assert_eq!(parse_say("  hi  ".into(), None, Vec::new(), None, None), Ok(Some(("hi".into(), Vec::new(), None, None))));
        assert_eq!(parse_say("   ".into(), None, Vec::new(), None, None), Ok(None));
        assert_eq!(parse_say("   ".into(), None, Vec::new(), Some(" ".into()), None), Ok(None), "an empty video is none");
        assert_eq!(parse_say("x".repeat(MAX_TEXT_CHARS + 1), None, Vec::new(), None, None), Err("too long"));
        assert_eq!(parse_say("x".repeat(MAX_TEXT_CHARS), None, Vec::new(), None, None).map(|s| s.map(|(t, ..)| t.chars().count())), Ok(Some(1500)));
        let code = "\n\n```rs\n\tfn main() {\n\n\n\n\n        go();\n    }\n```  \n\n";
        assert_eq!(parse_say(code.into(), None, Vec::new(), None, None), Ok(Some(("```rs\n\tfn main() {\n\n\n        go();\n    }\n```".into(), Vec::new(), None, None))));
        assert_eq!(parse_say(String::new(), Some("not-an-id".into()), Vec::new(), None, None), Err("bad picture"));
        assert_eq!(parse_say(String::new(), None, Vec::new(), Some("not-an-id".into()), None), Err("bad video"));
        let id = "6b1e0c3a-7c2d-4e5f-9a10-11b12c13d14e";
        assert_eq!(parse_say(String::new(), Some(id.into()), Vec::new(), None, None), Ok(Some((String::new(), vec![id.into()], None, None))));
        assert_eq!(parse_say(String::new(), None, Vec::new(), Some(id.to_uppercase()), None), Ok(Some((String::new(), Vec::new(), Some(id.into()), None))));
    }

    #[test]
    fn a_voice_message_alone_is_a_line() {
        let id = "6b1e0c3a-7c2d-4e5f-9a10-11b12c13d14e";
        assert_eq!(parse_say(String::new(), None, Vec::new(), None, Some(id.to_uppercase())), Ok(Some((String::new(), Vec::new(), None, Some(id.into())))));
        assert_eq!(parse_say("  ".into(), None, Vec::new(), None, Some(" ".into())), Ok(None), "an empty voice message is none");
        assert_eq!(parse_say(String::new(), None, Vec::new(), None, Some("nope".into())), Err(BAD_AUDIO));
        let frame: In = serde_json::from_str(&format!(r#"{{"type":"say","text":"","audio":"{id}"}}"#)).unwrap();
        assert!(matches!(frame, In::Say { audio: Some(ref a), .. } if a == id));
        let frame: In = serde_json::from_str(r#"{"type":"say","text":"hi"}"#).unwrap();
        assert!(matches!(frame, In::Say { audio: None, .. }), "an older page's say has no audio");
    }

    #[test]
    fn a_voice_message_is_kept_as_its_id_and_its_length() {
        let a = Audio { id: "6b1e0c3a-7c2d-4e5f-9a10-11b12c13d14e".into(), duration_ms: 4_250, peaks: None };
        assert_eq!(a.stored(), "6b1e0c3a-7c2d-4e5f-9a10-11b12c13d14e,4250");
        assert_eq!(Audio::parse(Some(&a.stored())), Some(a.clone()));
        assert_eq!(Audio::parse(Some("6b1e0c3a-7c2d-4e5f-9a10-11b12c13d14e")), None, "no length, no voice message");
        assert_eq!(Audio::parse(Some("x,1")), None);
        assert_eq!(Audio::parse(Some("6b1e0c3a-7c2d-4e5f-9a10-11b12c13d14e,-1")), None);
        assert_eq!(Audio::parse(None), None);
        let json = serde_json::to_value(&a).unwrap();
        assert_eq!(json, serde_json::json!({ "id": "6b1e0c3a-7c2d-4e5f-9a10-11b12c13d14e", "duration_ms": 4250 }));
        let line: Line = serde_json::from_value(serde_json::json!({
            "id": "1-0", "from": "al", "text": "", "verified": true, "groups": [],
            "avatar": null, "oauth_verified": false, "at": 0, "audio": json
        }))
        .unwrap();
        assert_eq!(line.audio.as_ref(), Some(&a));
        assert!(matches!(Reply::of(&line), Reply::Said(Quote { audio: true, .. })), "a quote says it answers a voice message");
        let kept: Line = serde_json::from_value(serde_json::json!({
            "id": "1-0", "from": "al", "text": "hi", "verified": true, "groups": [],
            "avatar": null, "oauth_verified": false, "at": 0
        }))
        .unwrap();
        assert_eq!(kept.audio, None, "a line kept before voice messages reads as none");
        assert!(!serde_json::to_string(&kept).unwrap().contains("audio"));
    }

    #[test]
    fn a_voice_message_keeps_its_waveform() {
        let id = "6b1e0c3a-7c2d-4e5f-9a10-11b12c13d14e";
        let peaks = Peaks::of(&[0.0, 0.25, 0.5, 1.0]).unwrap();
        let a = Audio { id: id.into(), duration_ms: 4_250, peaks: Some(peaks.clone()) };
        assert_eq!(a.stored(), format!("{id},4250,00193264"));
        assert_eq!(Audio::parse(Some(&a.stored())), Some(a.clone()));
        let json = serde_json::to_value(&a).unwrap();
        assert_eq!(json, serde_json::json!({ "id": id, "duration_ms": 4250, "peaks": [0.0, 0.25, 0.5, 1.0] }));
        assert_eq!(serde_json::from_value::<Audio>(json).unwrap(), a);
        assert_eq!(Audio::parse(Some(&format!("{id},4250,zz"))), Some(Audio { id: id.into(), duration_ms: 4_250, peaks: None }), "a bad waveform reads as flat");
        assert_eq!(Audio::parse(Some(&format!("{id},4250,65"))).unwrap().peaks, None, "over the top is no waveform");
        assert_eq!(Peaks::of_kept(&peaks.kept()), Some(peaks));
    }

    #[test]
    fn a_waveform_is_short_and_between_zero_and_one() {
        assert!(Peaks::of(&[0.5; 40]).is_some());
        assert!(Peaks::of(&[0.5; Peaks::MAX]).is_some());
        assert_eq!(Peaks::of(&[0.5; Peaks::MAX + 1]), None);
        assert_eq!(Peaks::of(&[]), None);
        assert_eq!(Peaks::of(&[0.2, 1.01]), None);
        assert_eq!(Peaks::of(&[-0.01]), None);
        assert_eq!(Peaks::of(&[f64::NAN]), None);
        assert_eq!(Peaks::of(&[f64::INFINITY]), None);
        assert_eq!(Peaks::of_kept(&[101]), None);
        assert_eq!(Peaks::of_kept(&[-1]), None);
        assert!(serde_json::from_value::<Audio>(serde_json::json!({ "id": "a", "duration_ms": 1, "peaks": [2.0] })).is_err());
    }

    #[test]
    fn a_video_is_kept_as_its_id_and_its_posters() {
        let v = Video { id: "6b1e0c3a-7c2d-4e5f-9a10-11b12c13d14e".into(), poster: "7c2d0c3a-7c2d-4e5f-9a10-11b12c13d14e".into(), ..Video::default() };
        assert_eq!(Video::parse(Some(&v.stored())), Some(v.clone()));
        assert_eq!(Video::parse(Some("6b1e0c3a-7c2d-4e5f-9a10-11b12c13d14e")), None, "no poster, no video");
        assert_eq!(Video::parse(Some("x,y")), None);
        assert_eq!(Video::parse(None), None);
        let json = serde_json::to_value(&v).unwrap();
        assert_eq!(json["poster"], "7c2d0c3a-7c2d-4e5f-9a10-11b12c13d14e");
        assert!(json.get("duration_ms").is_none() && json.get("width").is_none(), "an old video sends no facts it does not have");
    }

    #[test]
    fn a_video_keeps_its_length_size_and_bytes() {
        let v = Video {
            id: "6b1e0c3a-7c2d-4e5f-9a10-11b12c13d14e".into(),
            poster: "7c2d0c3a-7c2d-4e5f-9a10-11b12c13d14e".into(),
            duration_ms: Some(14_200),
            width: Some(720),
            height: Some(1280),
            bytes: Some(2_411_724),
        };
        assert_eq!(v.stored(), "6b1e0c3a-7c2d-4e5f-9a10-11b12c13d14e,7c2d0c3a-7c2d-4e5f-9a10-11b12c13d14e,14200,720,1280,2411724");
        assert_eq!(Video::parse(Some(&v.stored())), Some(v.clone()));
        let json = serde_json::to_value(&v).unwrap();
        assert_eq!(json["duration_ms"], 14_200);
        assert_eq!(json["width"], 720);
        assert_eq!(json["height"], 1280);
        assert_eq!(json["bytes"], 2_411_724);
        let old = Video::parse(Some("6b1e0c3a-7c2d-4e5f-9a10-11b12c13d14e,7c2d0c3a-7c2d-4e5f-9a10-11b12c13d14e")).unwrap();
        assert_eq!((old.duration_ms, old.width, old.height, old.bytes), (None, None, None, None), "rows from before the size keep working");
        let part = Video::parse(Some("6b1e0c3a-7c2d-4e5f-9a10-11b12c13d14e,7c2d0c3a-7c2d-4e5f-9a10-11b12c13d14e,9000,0,0,512")).unwrap();
        assert_eq!((part.duration_ms, part.width, part.height, part.bytes), (Some(9000), None, None, Some(512)), "a zero is unknown");
        let bad = Video::parse(Some("6b1e0c3a-7c2d-4e5f-9a10-11b12c13d14e,7c2d0c3a-7c2d-4e5f-9a10-11b12c13d14e,x,-4,,9")).unwrap();
        assert_eq!((bad.duration_ms, bad.width, bad.height, bad.bytes), (None, None, None, Some(9)));
        assert_eq!(Video::parse(Some(&v.stored())).unwrap().stored().split(',').nth(1), Some("7c2d0c3a-7c2d-4e5f-9a10-11b12c13d14e"), "the poster stays the second field");
    }

    fn about(wait: Duration, secs: f64) -> bool {
        (wait.as_secs_f64() - secs).abs() < 0.01
    }

    #[test]
    fn a_login_has_three_lines_then_one_every_three_and_a_third_seconds() {
        let now = Instant::now();
        let mut b = Bucket::new(LOGIN_TIER, now);
        for _ in 0..3 {
            assert!(b.take(LOGIN_TIER, now).is_ok());
        }
        assert!(about(b.take(LOGIN_TIER, now).unwrap_err(), 10.0 / 3.0));
        assert!(b.take(LOGIN_TIER, now + Duration::from_millis(3334)).is_ok());
        assert!(b.take(LOGIN_TIER, now + Duration::from_millis(3334)).is_err());
    }

    #[test]
    fn the_bucket_is_the_speakers_not_the_sockets() {
        let limiter = Limiter::new();
        let now = Instant::now();
        let alice = Uuid::from_u128(1);
        for _ in 0..3 {
            assert!(limiter.take_at(alice, "room", now).is_ok());
        }
        assert!(limiter.take_at(alice, "room", now).is_err());
        assert!(limiter.take_at(alice, "other", now).is_ok());
        assert!(limiter.take_at(Uuid::nil(), "room", now).is_ok());
    }

    #[test]
    fn full_buckets_are_forgotten() {
        let limiter = Limiter::new();
        let now = Instant::now();
        let alice = Uuid::from_u128(1);
        let bob = Uuid::nil();
        limiter.take_at(bob, "room", now).unwrap();
        let late = now + SWEEP_EVERY - Duration::from_secs(5);
        for _ in 0..3 {
            limiter.take_at(alice, "room", late).unwrap();
        }
        assert_eq!(limiter.inner.lock().unwrap().by_speaker.len(), 2);
        let carol = Uuid::from_u128(2);
        limiter.take_at(carol, "room", now + SWEEP_EVERY).unwrap();
        let kept: Vec<Uuid> = limiter.inner.lock().unwrap().by_speaker.keys().map(|(s, _)| *s).collect();
        assert_eq!(kept.len(), 2, "{kept:?}");
        assert!(kept.contains(&alice) && kept.contains(&carol), "{kept:?}");
    }

    #[test]
    fn a_refused_line_says_how_long() {
        assert_eq!(serde_json::to_string(&slow(Duration::from_micros(1_234_500))).unwrap(), r#"{"type":"error","error":"slow down","wait":1235}"#);
        assert_eq!(serde_json::to_string(&slow(Duration::from_secs(30))).unwrap(), r#"{"type":"error","error":"slow down","wait":30000}"#);
        assert_eq!(serde_json::to_string(&VPN_FRAME).unwrap(), r#"{"type":"error","error":"turn off your vpn to post. you can still read.","code":"vpn"}"#);
    }

    #[test]
    fn server_socket_frames_parse() {
        match serde_json::from_str::<In>(r#"{"type":"say","text":"hi","channel":"clips"}"#).unwrap() {
            In::Say { text, channel, .. } => {
                assert_eq!(text, "hi");
                assert_eq!(channel.as_deref(), Some("clips"));
            }
            _ => panic!("not a say"),
        }
        match serde_json::from_str::<In>(r#"{"type":"say","text":"hi"}"#).unwrap() {
            In::Say { channel, .. } => assert_eq!(channel, None),
            _ => panic!("not a say"),
        }
        assert!(matches!(serde_json::from_str::<In>(r#"{"type":"join","channel":"clips"}"#).unwrap(), In::Join { channel } if channel == "clips"));
        match serde_json::from_str::<In>(r#"{"type":"since","since":{"general":"1729000000000-0"}}"#).unwrap() {
            In::Since { since } => assert_eq!(since.get("general").map(String::as_str), Some("1729000000000-0")),
            _ => panic!("not a since"),
        }
    }

    #[test]
    fn a_lines_picture_sizes_ride_the_stream_and_the_frame() {
        let entry = |fields: &[(&str, &str)]| {
            let mut entry = StreamId { id: "5-0".into(), ..StreamId::default() };
            for (k, v) in fields {
                entry.map.insert((*k).into(), redis::Value::BulkString(v.as_bytes().to_vec()));
            }
            entry
        };
        let mut sizes = Sizes::new();
        sizes.insert("a".into(), [640, 240]);
        sizes.insert("gone".into(), [1, 1]);
        let dim = sizes_field(&sizes).unwrap();
        let line = line_from(entry(&[("from", "al"), ("text", ""), ("img", "a"), ("imgs", "b"), ("dim", &dim)])).unwrap();
        assert_eq!(line.images, vec!["a".to_owned(), "b".to_owned()]);
        assert_eq!(line.sizes.len(), 1, "only the line's own pictures");
        assert_eq!(line.sizes.get("a"), Some(&[640, 240]));
        let json = serde_json::to_value(&line).unwrap();
        assert_eq!(json["sizes"], serde_json::json!({ "a": [640, 240] }));
        let old = line_from(entry(&[("from", "al"), ("text", ""), ("img", "a")])).unwrap();
        assert!(old.sizes.is_empty());
        assert!(serde_json::to_value(&old).unwrap().get("sizes").is_none(), "left out when none");
        assert!(sizes_from(Some("{\"a\":[0,5]}".into())).is_empty());
        assert!(sizes_from(Some("garbage".into())).is_empty());
        assert_eq!(sizes_field(&Sizes::new()), None);
    }

    #[test]
    fn fill_asks_only_for_pictures_with_no_size_yet() {
        let mut a = line_with_pictures(&["p", "q"]);
        a.sizes.insert("p".into(), [2, 1]);
        let mut b = line_with_pictures(&["q", "r"]);
        let mut lines = vec![&mut a, &mut b];
        assert_eq!(unsized_pictures(&lines), vec!["q", "r"]);
        let mut found = Sizes::new();
        found.insert("q".into(), [3, 4]);
        found.insert("p".into(), [9, 9]);
        put_sizes(&mut lines, &found);
        assert_eq!(a.sizes.get("p"), Some(&[2, 1]), "a size the line already has wins");
        assert_eq!(a.sizes.get("q"), Some(&[3, 4]));
        assert_eq!(b.sizes.get("q"), Some(&[3, 4]));
        assert!(!b.sizes.contains_key("r"));
    }

    fn line_with_pictures(images: &[&str]) -> Line {
        let joined = images.join(",");
        let mut entry = StreamId { id: "5-0".into(), ..StreamId::default() };
        for (k, v) in [("from", "al"), ("text", ""), ("img", joined.as_str())] {
            entry.map.insert(k.into(), redis::Value::BulkString(v.as_bytes().to_vec()));
        }
        line_from(entry).unwrap()
    }

    #[test]
    fn a_lines_mentions_ride_the_frame_and_are_left_out_when_none() {
        let entry = |fields: &[(&str, &str)]| {
            let mut entry = StreamId { id: "5-0".into(), ..StreamId::default() };
            for (k, v) in fields {
                entry.map.insert((*k).into(), redis::Value::BulkString(v.as_bytes().to_vec()));
            }
            entry
        };
        let named = line_from(entry(&[("from", "al"), ("text", "hi @bob @carol"), ("v", "1"), ("m", "bob,carol")])).unwrap();
        assert_eq!(named.mentions, vec!["bob", "carol"]);
        let json = serde_json::to_value(&named).unwrap();
        assert_eq!(json["mentions"], serde_json::json!(["bob", "carol"]));
        assert_eq!(json["text"], "hi @bob @carol", "the text is kept as said");
        let Event::Line(_, chat, rt) = Event::line(named, "chat:al") else { panic!("not a line") };
        assert!(chat.as_str().contains(r#""mentions":["bob","carol"]"#), "{}", chat.as_str());
        assert!(rt.as_str().contains(r#""mentions":["bob","carol"]"#), "{}", rt.as_str());
        let plain = line_from(entry(&[("from", "al"), ("text", "hi"), ("v", "1")])).unwrap();
        assert!(plain.mentions.is_empty());
        assert!(!serde_json::to_string(&plain).unwrap().contains("mentions"));
        let pinned: Line = serde_json::from_value(serde_json::json!({
            "id": "5-0", "from": "al", "text": "hi", "verified": true, "groups": [],
            "avatar": null, "oauth_verified": false, "at": 0
        }))
        .unwrap();
        assert!(pinned.mentions.is_empty(), "a line kept before mentions still reads");
    }

    #[test]
    fn a_delete_frame_names_the_line() {
        assert_eq!(serde_json::to_string(&Out::Delete { id: "1-0" }).unwrap(), r#"{"type":"delete","id":"1-0"}"#);
        assert_eq!(
            serde_json::to_string(&Out::ChannelDelete { channel: "general", id: "1-0" }).unwrap(),
            r#"{"type":"delete","channel":"general","id":"1-0"}"#
        );
    }

    #[test]
    fn reaction_frames() {
        match serde_json::from_str::<In>(r#"{"type":"react","id":"1729000000000-0","emoji":"👍","on":true,"channel":"clips"}"#).unwrap() {
            In::React { id, emoji, on, channel } => {
                assert_eq!((id.as_str(), emoji.as_str(), on, channel.as_deref()), ("1729000000000-0", "👍", true, Some("clips")));
            }
            _ => panic!("not a react"),
        }
        assert!(matches!(serde_json::from_str::<In>(r#"{"type":"react","id":"1-0","emoji":"👍","on":false}"#).unwrap(), In::React { on: false, channel: None, .. }));
        let react = React { id: "1-0".into(), emoji: "🔥".into(), who: "bob".into(), on: true };
        assert_eq!(serde_json::to_string(&Out::React(&react)).unwrap(), r#"{"type":"react","id":"1-0","emoji":"🔥","who":"bob","on":true}"#);
        assert_eq!(
            serde_json::to_string(&Out::ChannelReact { channel: "general", react: &react }).unwrap(),
            r#"{"type":"react","channel":"general","id":"1-0","emoji":"🔥","who":"bob","on":true}"#
        );
        assert_eq!(
            serde_json::to_string(&Out::ReactRefused { error: SLOW_DOWN, react: "1-0", wait: Some(900) }).unwrap(),
            r#"{"type":"error","error":"slow down","react":"1-0","wait":900}"#
        );
        let mut entry = StreamId { id: "5-0".into(), ..StreamId::default() };
        for (k, v) in [("l", "1-0"), ("e", "🔥"), ("w", "bob"), ("on", "0")] {
            entry.map.insert(k.into(), redis::Value::BulkString(v.as_bytes().to_vec()));
        }
        assert_eq!(react_from(&entry), Some(React { on: false, ..react.clone() }));
        assert_ne!(react_key("bob"), room_key("bob"));
        assert!(!react_key("bob").starts_with("chat:"));
    }

    #[test]
    fn a_reaction_has_its_own_bucket() {
        let limiter = Limiter::for_reactions();
        let me = Uuid::nil();
        let now = Instant::now();
        for _ in 0..10 {
            assert!(limiter.take_at(me, "room", now).is_ok());
        }
        let wait = limiter.take_at(me, "room", now).unwrap_err();
        assert!(about(wait, 1.0), "{wait:?}");
    }

    #[test]
    fn text_is_trimmed_and_control_free() {
        assert_eq!(clean_text("  hi  "), "hi");
        assert_eq!(clean_lines("  hi  "), "hi");
        assert_eq!(clean_lines("\n \n  a\n    b \n\n"), "  a\n    b");
        assert_eq!(clean_lines("a\n\n\n\n\nb"), "a\n\n\nb");
        assert_eq!(clean_lines("a\tb\u{7}c"), "a\tbc");
        assert_eq!(clean_lines(" \n\t\n "), "");
        assert_eq!(clean_text("a\tb\u{7}c"), "abc");
        assert_eq!(clean_text("a\r\nb"), "a\nb");
        assert_eq!(clean_text("\n\n\nhi\n\n\n"), "hi");
        assert_eq!(clean_text("\u{1F600} ok"), "\u{1F600} ok");
    }

    #[test]
    fn text_newlines_are_capped_at_two() {
        assert_eq!(clean_text("a\n\n\n\n\nb"), "a\n\nb");
        assert_eq!(clean_text("a\n \n \n \nb").matches('\n').count(), 2);
        let tall = format!("a{}b", "\n".repeat(498));
        assert_eq!(clean_text(&tall), "a\n\nb");
    }

    #[test]
    fn text_invisible_format_characters_go() {
        assert_eq!(clean_text("\u{202E}abc\u{200B}\u{FEFF}"), "abc");
        assert_eq!(clean_text("\u{200F}\u{2066}x\u{2069}\u{00AD}"), "x");
        let family = "\u{1F468}\u{200D}\u{1F469}\u{200D}\u{1F467}";
        assert_eq!(clean_text(family), family);
    }

    #[test]
    fn text_combining_marks_are_capped() {
        let zalgo = format!("e{}x", "\u{0301}".repeat(40));
        assert_eq!(clean_text(&zalgo), format!("e{}x", "\u{0301}".repeat(MAX_COMBINING)));
        assert_eq!(clean_text("e\u{0301}\u{0308}a\u{0300}\u{0302}"), "e\u{0301}\u{0308}a\u{0300}\u{0302}");
    }

    #[test]
    fn stream_ids_order_like_redis() {
        assert_eq!(id_parts("1729000000000-3"), (1729000000000, 3));
        assert_eq!(id_parts("0-0"), (0, 0));
        assert_eq!(id_parts("garbage"), (0, 0));
        assert_eq!(id_parts(""), (0, 0));
        assert!(id_parts("1729000000000-10") > id_parts("1729000000000-9"));
        assert!(id_parts("1729000000001-0") > id_parts("1729000000000-99"));
    }

    fn pool_that_never_answers() -> PgPool {
        sqlx::postgres::PgPoolOptions::new()
            .acquire_timeout(Duration::from_secs(5))
            .connect_lazy("postgres://u:p@127.0.0.1:1/x")
            .expect("a pool that is never connected")
    }

    #[tokio::test]
    async fn a_face_at_the_say_waits_two_seconds_at_most() {
        let pool = pool_that_never_answers();
        let who = Who { from: "bob".to_owned(), groups: Vec::new(), user_id: Uuid::nil() };
        let started = Instant::now();
        let face = face_now(&pool, "room", &who).await;
        let took = started.elapsed();
        assert_eq!(face, Face::default());
        assert!(took < Duration::from_secs(3), "face_now held the socket for {took:?}");
    }

    #[tokio::test]
    async fn faces_on_the_way_out_wait_two_seconds_at_most() {
        let pool = pool_that_never_answers();
        let mut lines = vec![Line {
            id: "1729000000000-0".into(),
            from: "bob".into(),
            text: "hi".into(),
            verified: true,
            groups: Vec::new(),
            avatar: Some(7),
            oauth_verified: true,
            has_page: None,
            user_id: Some(Uuid::nil()),
            at: 1729000000000,
            image: None,
            images: Vec::new(),
            video: None,
            audio: None,
            reply: None,
            mentions: Vec::new(),
            reactions: Vec::new(),
            embed: None,
            sizes: Sizes::new(),
        }];
        let started = Instant::now();
        with_faces(&pool, &mut lines).await;
        let took = started.elapsed();
        assert_eq!(lines[0].avatar, Some(7), "a line the database did not answer for is left as written");
        assert!(lines[0].oauth_verified, "and so is its mark");
        assert!(took < Duration::from_secs(3), "with_faces held the socket for {took:?}");
    }

    #[tokio::test]
    #[ignore]
    async fn a_face_follows_a_rename_for_the_hold_and_then_is_the_letter() {
        use crate::auth::tests::{row, test_db};

        let pool = test_db().await;
        let run = std::process::id();
        let alice_name = format!("alice5-{run}");
        let alice = row(&pool, &alice_name, Some("alice-hash")).await;
        sqlx::query("UPDATE users SET avatar_at = to_timestamp(1690000000) WHERE id = $1").bind(alice).execute(&pool).await.unwrap();
        let mut lines = vec![Line {
            id: "1729000000000-0".into(),
            from: alice_name.clone(),
            text: "hi".into(),
            verified: true,
            groups: Vec::new(),
            avatar: None,
            oauth_verified: false,
            has_page: None,
            user_id: Some(alice),
            at: 1729000000000,
            image: None,
            images: Vec::new(),
            video: None,
            audio: None,
            reply: None,
            mentions: Vec::new(),
            reactions: Vec::new(),
            embed: None,
            sizes: Sizes::new(),
        }];
        with_faces(&pool, &mut lines).await;
        assert_eq!(lines[0].avatar, Some(1690000000));
        assert!(!lines[0].oauth_verified, "nothing linked: no oauth mark");
        sqlx::query("INSERT INTO oauth_identities (user_id, provider, provider_user_id) VALUES ($1, 'google', $2)")
            .bind(alice)
            .bind(format!("face-{run}"))
            .execute(&pool)
            .await
            .unwrap();
        with_faces(&pool, &mut lines).await;
        assert!(lines[0].oauth_verified, "linked: the mark, on her old lines too");

        let bob_name = format!("bob5-{run}");
        sqlx::query("UPDATE users SET name = $2, renamed_at = now() WHERE id = $1").bind(alice).bind(&bob_name).execute(&pool).await.unwrap();
        sqlx::query("INSERT INTO held_names (name, user_id, until) VALUES ($1, $2, now() + interval '30 days')")
            .bind(&alice_name)
            .bind(alice)
            .execute(&pool)
            .await
            .unwrap();
        lines[0].avatar = None;
        with_faces(&pool, &mut lines).await;
        assert_eq!(lines[0].avatar, Some(1690000000), "the face follows a rename for the hold's length");
        assert!(lines[0].oauth_verified, "and the mark with it");

        sqlx::query("UPDATE held_names SET until = now() - interval '1 second' WHERE name = $1").bind(&alice_name).execute(&pool).await.unwrap();
        with_faces(&pool, &mut lines).await;
        assert_eq!(lines[0].avatar, None, "after the hold the old name is not the account's: the letter");
        assert!(!lines[0].oauth_verified, "nor the mark");

        let stranger = row(&pool, &alice_name, Some("stranger-hash")).await;
        sqlx::query("UPDATE users SET avatar_at = to_timestamp(1700000000) WHERE id = $1").bind(stranger).execute(&pool).await.unwrap();
        lines[0].avatar = Some(1690000000);
        with_faces(&pool, &mut lines).await;
        assert_eq!(lines[0].avatar, None, "a stranger on the freed name is nobody's picture on the account's words");
    }

    #[test]
    fn a_socket_opens_with_ready_and_a_hello_can_name_its_last_line() {
        assert_eq!(serde_json::to_string(&Out::Ready { reader: false }).unwrap(), r#"{"type":"ready"}"#);
        assert_eq!(serde_json::to_string(&Out::Ready { reader: true }).unwrap(), r#"{"type":"ready","reader":true}"#);
        match serde_json::from_str::<In>(r#"{"type":"hello","since":"1729000000000-3"}"#).unwrap() {
            In::Hello(hello) => assert_eq!(hello.since.as_deref(), Some("1729000000000-3")),
            _ => panic!("not a hello"),
        }
        match serde_json::from_str::<In>(r#"{"type":"hello"}"#).unwrap() {
            In::Hello(hello) => assert!(hello.since.is_none()),
            _ => panic!("not a hello"),
        }
    }

    #[test]
    fn a_broadcast_is_written_once_and_every_socket_sends_the_same_bytes() {
        let line = Line {
            id: "1729000000000-0".into(),
            from: "bob".into(),
            text: "hi".into(),
            verified: true,
            groups: Vec::new(),
            avatar: Some(7),
            oauth_verified: true,
            has_page: None,
            user_id: Some(Uuid::nil()),
            at: 1729000000000,
            image: None,
            images: Vec::new(),
            video: None,
            audio: None,
            reply: None,
            mentions: Vec::new(),
            reactions: Vec::new(),
            embed: None,
            sizes: Sizes::new(),
        };
        let written = serde_json::to_string(&Out::Message(&line)).unwrap();
        let (tx, mut a) = broadcast::channel(4);
        let mut b = tx.subscribe();
        assert!(tx.send(Event::line(line, "chat:bob")).is_ok());
        let (Ok(Event::Line(_, one, _)), Ok(Event::Line(_, two, _))) = (a.try_recv(), b.try_recv()) else { panic!("no line") };
        assert_eq!(one.as_str(), written);
        assert!(!written.contains("user_id"));
        assert_eq!(one.as_str().as_ptr(), two.as_str().as_ptr(), "the two sockets share one buffer");
        let react = Event::react(React { id: "1729000000000-0".into(), emoji: "🔥".into(), who: "ann".into(), on: true }, "chat:bob");
        let Event::React(r, frame, _) = react else { panic!("not a react") };
        assert_eq!(frame.as_str(), serde_json::to_string(&Out::React(&r)).unwrap());
        let Event::Delete(_, frame, rt) = Event::delete("1729000000000-0", "chat:bob") else { panic!("not a delete") };
        assert_eq!(rt.as_str(), r#"{"type":"delete","topic":"chat:bob","id":"1729000000000-0"}"#);
        assert_eq!(frame.as_str(), r#"{"type":"delete","id":"1729000000000-0"}"#);
        let Event::Count(_, frame) = Event::count(3) else { panic!("not a count") };
        assert_eq!(frame.as_str(), r#"{"type":"count","count":3}"#);
    }

    struct Rig {
        pool: PgPool,
        redis: Redis,
        addr: SocketAddr,
        _stop: watch::Sender<bool>,
    }

    async fn test_state() -> (ChatState, watch::Sender<bool>) {
        state_on(crate::auth::tests::test_db().await).await
    }

    async fn state_on(pool: PgPool) -> (ChatState, watch::Sender<bool>) {
        let url = std::env::var("REDIS_URL").unwrap_or_else(|_| "redis://127.0.0.1:6379/15".into());
        let redis = crate::connect_redis(&url).await;
        let (stop, shutdown) = watch::channel(false);
        let client = redis::Client::open(url.as_str()).unwrap();
        let state = ChatState {
            db: pool.clone(),
            redis: redis.clone(),
            client: client.clone(),
            rooms: Rooms::default(),
            sockets: IpSlots::new(MAX_CHAT_SOCKETS_PER_IP),
            rt_sockets: IpSlots::new(crate::rt::MAX_SOCKETS_PER_IP),
            gateway: crate::events::Gateway::new(pool.clone(), redis.clone(), client, shutdown.clone(), Vec::new()),
            newest: crate::newest::Reads::default(),
            limiter: Arc::new(Limiter::new()),
            reacts: Arc::new(Limiter::for_reactions()),
            shutdown,
            persist: false,
            admins: Vec::new(),
        };
        (state, stop)
    }

    async fn state_counted_by(gap: &crate::auth::tests::Gap) -> (ChatState, watch::Sender<bool>) {
        let (mut state, stop) = test_state().await;
        state.db = gap.pool().await;
        (state, stop)
    }

    async fn rig() -> Rig {
        rig_of(false).await
    }

    async fn rig_of(persist: bool) -> Rig {
        rig_on(crate::auth::tests::test_db().await, persist).await
    }

    async fn rig_on(pool: PgPool, persist: bool) -> Rig {
        let (mut state, stop) = state_on(pool).await;
        state.persist = persist;
        let (pool, redis) = (state.db.clone(), state.redis.clone());
        let limits = crate::ratelimit::ByIp { redis: redis.clone(), rule: crate::ratelimit::chat_rule };
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let app = router(state, limits);
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        Rig { pool, redis, addr, _stop: stop }
    }

    async fn say_in(redis: &Redis, room: &str, fields: &[(&str, &str)]) -> String {
        let id: String = redis.clone().xadd(room_key(room), "*", fields).await.unwrap();
        id
    }

    async fn held_by_name(pool: &PgPool, room: &str) -> Held {
        let uid: Uuid = sqlx::query_scalar("SELECT uid FROM channels WHERE server || '/' || name = $1").bind(room).fetch_one(pool).await.unwrap();
        hold(pool, uid).await.ok().unwrap().unwrap()
    }

    async fn cookie_of(pool: &PgPool, id: Uuid, name: &str) -> String {
        let token = crate::auth::open_login(pool, &crate::auth::Account { id, name: name.to_owned() }).await.unwrap();
        format!("login={token}")
    }

    async fn latest_of(rig: &Rig, path: &str, cookie: Option<&str>) -> (u16, String, serde_json::Value) {
        let mut ask = reqwest::Client::new().get(format!("http://{}{path}", rig.addr));
        if let Some(cookie) = cookie {
            ask = ask.header("cookie", cookie);
        }
        let res = ask.send().await.unwrap();
        let status = res.status().as_u16();
        let cache = res.headers().get("cache-control").and_then(|v| v.to_str().ok()).unwrap_or("").to_owned();
        (status, cache, res.json().await.unwrap_or(serde_json::Value::Null))
    }

    fn ids_of(answer: &serde_json::Value) -> Vec<String> {
        answer["lines"].as_array().map(|lines| lines.iter().map(|l| l["id"].as_str().unwrap_or("").to_owned()).collect()).unwrap_or_default()
    }

    #[tokio::test]
    #[ignore]
    async fn a_quiet_socket_takes_under_100_kb() {
        use futures_util::{SinkExt, StreamExt};
        use tokio_tungstenite::tungstenite::{client::IntoClientRequest, protocol::WebSocketConfig, Message};

        if std::env::var_os("HEAP_FRESH_PROCESS").is_none() {
            let name = "chat::tests::a_quiet_socket_takes_under_100_kb";
            let run = std::process::Command::new(std::env::current_exe().unwrap()).args(["--exact", name, "--ignored", "--nocapture"]).env("HEAP_FRESH_PROCESS", "1").output().unwrap();
            let said = format!("{}{}", String::from_utf8_lossy(&run.stdout), String::from_utf8_lossy(&run.stderr));
            assert!(run.status.success() && said.contains("1 passed"), "{said}");
            return;
        }
        let (state, _stop) = test_state().await;
        let server = format!("quiet{}", std::process::id());
        sqlx::query("INSERT INTO groups (name, badge, color) VALUES ($1, 'QT', '#5865f2')").bind(&server).execute(&state.db).await.unwrap();
        sqlx::query("INSERT INTO channels (server, name, home) VALUES ($1, 'general', true)").bind(&server).execute(&state.db).await.unwrap();
        let limits = crate::ratelimit::ByIp { redis: state.redis.clone(), rule: crate::ratelimit::chat_rule };
        let events = crate::events::routes(state.gateway.clone());
        let mut addrs = Vec::new();
        for app in [router(state, limits), events] {
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            addrs.push(listener.local_addr().unwrap());
            tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        }
        let run: u8 = rand::random();
        let mut each = Vec::new();
        for (kind, (addr, path)) in [(addrs[0], "/rt".to_owned()), (addrs[1], "/events".to_owned()), (addrs[0], format!("/chat/{server}/general"))].into_iter().enumerate() {
            let mut open = Vec::new();
            let mut before = 0;
            for n in 0..=200 {
                let mut ask = format!("ws://{addr}{path}").into_client_request().unwrap();
                ask.headers_mut().insert("x-forwarded-for", format!("10.{run}.{kind}.{n}").parse().unwrap());
                let small = WebSocketConfig::default().read_buffer_size(1024);
                let (mut ws, _) = tokio_tungstenite::connect_async_with_config(ask, Some(small), false).await.unwrap();
                ws.send(Message::text(r#"{"type":"hello","v":1}"#)).await.unwrap();
                tokio::time::timeout(Duration::from_secs(10), ws.next()).await.expect("an answer to the hello").unwrap().unwrap();
                open.push(ws);
                if n == 0 {
                    before = crate::heap::counted::in_use();
                }
            }
            each.push((path, (crate::heap::counted::in_use() - before) / 200 / 1024));
        }
        println!("KB each: {each:?}");
        assert!(each.iter().all(|(_, kb)| *kb < 100), "KB for each open socket: {each:?}");
    }

    #[tokio::test]
    #[ignore]
    async fn older_lines_say_from_where_on_none_is_missing_but_the_deleted() {
        let rig = rig().await;
        let server = format!("kept{}{}", std::process::id(), rand::random::<u16>());
        sqlx::query("INSERT INTO groups (name, badge, color) VALUES ($1, 'KP', '#5865f2')").bind(&server).execute(&rig.pool).await.unwrap();
        for channel in ["short", "long", "gone"] {
            sqlx::query("INSERT INTO channels (server, name, home) VALUES ($1, $2, $2 = 'short')").bind(&server).bind(channel).execute(&rig.pool).await.unwrap();
        }
        let older = async |rig: &Rig, channel: &str| {
            let (status, _, answer) = latest_of(rig, &format!("/chat/{server}/{channel}/before?id=9999999999999-0"), None).await;
            assert_eq!(status, 200);
            (ids_of(&answer), answer.get("kept_from").map(|id| id.as_str().unwrap().to_owned()))
        };
        let ms = |id: &str| id.split_once('-').unwrap().0.parse::<i64>().unwrap();
        let fields = [("from", "ann"), ("text", "hi"), ("v", "1")];
        let mut r = rig.redis.clone();
        let said = async |channel: &str, count: usize| {
            let key = room_key(&format!("{server}/{channel}"));
            let mut ids: Vec<String> = Vec::new();
            for _ in 0..count {
                let id: Option<String> = rig.redis.clone().xadd_maxlen(&key, StreamMaxlen::Approx(KEEP_LINES), "*", &fields).await.unwrap();
                ids.push(id.unwrap());
            }
            let _: bool = rig.redis.clone().expire(&key, ROOM_TTL_SECS).await.unwrap();
            ids
        };

        let short = said("short", 3).await;
        let key = room_key(&format!("{server}/short"));
        let _: i64 = r.xdel(&key, &[&short[0]]).await.unwrap();
        let (left, kept) = older(&rig, "short").await;
        assert_eq!(left, short[1..]);
        assert!(ms(&kept.unwrap()) <= ms(&short[0]), "the oldest line of a short channel is known deleted");
        let _: i64 = r.xdel(&key, &short[1..]).await.unwrap();
        let (left, kept) = older(&rig, "short").await;
        assert_eq!(left, Vec::<String>::new());
        assert!(ms(&kept.unwrap()) <= ms(&short[0]), "and so is every line of it");

        let long = said("long", 2 * KEEP_LINES).await;
        let (_, kept) = older(&rig, "long").await;
        let kept = kept.unwrap();
        let at = long.iter().position(|id| *id == kept).unwrap();
        assert!(at > 0 && at <= KEEP_LINES, "{at}");
        let (from, to) = (format!("{server}/long"), format!("{server}/moved"));
        sqlx::query("UPDATE channels SET name = 'moved' WHERE server = $1 AND name = 'long'").bind(&server).execute(&rig.pool).await.unwrap();
        crate::set_aside::move_stream(&rig.redis, &from, &to).await.ok().unwrap();
        assert_eq!(older(&rig, "moved").await.1, Some(kept), "a renamed channel keeps what it knows");

        assert_eq!(older(&rig, "gone").await, (Vec::new(), None), "no stream: nothing is claimed");
        let (_, _, latest) = latest_of(&rig, &format!("/chat/{server}/moved/before"), None).await;
        assert!(latest.get("kept_from").is_none(), "the newest lines are answered as before");

        let persisting = rig_of(true).await;
        assert_eq!(older(&persisting, "gone").await.1.as_deref(), Some("0-0"));
        assert_eq!(older(&persisting, "moved").await.1.as_deref(), Some("0-0"));

        let _: i64 = r.del(&[key, room_key(&to)]).await.unwrap();
        sqlx::query("DELETE FROM groups WHERE name = $1").bind(&server).execute(&rig.pool).await.unwrap();
    }

    async fn rooms_of(pool: &PgPool, server: &str) -> Vec<crate::saved_lines::Room> {
        crate::saved_lines::text_rooms(pool).await.unwrap().into_iter().filter(|room| room.name.starts_with(&format!("{server}/"))).collect()
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn a_channel_redis_let_go_of_still_shows_its_saved_lines() {
        let mut seen = Vec::new();
        for persist in [true, false] {
            let desk = Desk::with("qui", persist).await;
            let room = desk.room("general");
            let ids: Vec<String> = (0..230).map(|n| format!("{}-0", 1_700_000_000_000_u64 + n)).collect();
            for id in &ids {
                history::store(&desk.rig.pool, &room, id, ("ann", None), "words", None, (None, None), false, &[], None, &[]).await.unwrap();
            }
            let get = |path: String| latest_of(&desk.rig, Box::leak(path.into_boxed_str()), None);
            let quiet = ids_of(&get(format!("/chat/{room}/before")).await.2);
            let new = say_in(&desk.rig.redis, &room, &[("from", "ann"), ("text", "back"), ("v", "0")]).await;
            let (_, _, latest) = get(format!("/chat/{room}/before")).await;
            let (_, _, older) = get(format!("/chat/{room}/before?id={}", ids[30])).await;
            let mut down = vec![ids[30].clone()];
            while let next @ [_, ..] = ids_of(&get(format!("/chat/{room}/after?id={}", down.last().unwrap())).await.2).as_slice() {
                assert!(next.len() <= 50, "a page at a time");
                down.extend_from_slice(next);
            }
            let (_, _, around) = get(format!("/chat/{room}/around/{}", ids[229])).await;
            let (_, _, around_new) = get(format!("/chat/{room}/around/{new}")).await;
            seen.push([quiet.len(), ids_of(&latest).len(), ids_of(&older).len(), ids_of(&around).len(), ids_of(&around_new).len()]);
            if persist {
                assert_eq!(quiet, ids[30..], "the newest 200, oldest first");
                assert_eq!(ids_of(&latest), [&ids[31..], std::slice::from_ref(&new)].concat(), "one new line does not hide the old ones");
                assert_eq!(ids_of(&older), ids[..30], "and the first line is reached");
                assert_eq!(down, [&ids[30..], std::slice::from_ref(&new)].concat(), "down from an old line to the new one, saved and live, none missing or twice");
                assert_eq!(ids_of(&around_new).last(), Some(&new));
                let page = desk.reads("general").await[3].clone();
                assert_eq!(page.len(), 100, "the group's first lines are filled too");
                assert_eq!(page.last(), Some(&new));
            }
            let _: () = desk.rig.redis.clone().del(room_key(&room)).await.unwrap();
            sqlx::query("DELETE FROM chat_lines WHERE channel = $1").bind(&room).execute(&desk.rig.pool).await.unwrap();
            desk.close().await;
        }
        assert_eq!(seen, [[200, 200, 30, 41, 41], [0, 1, 0, 0, 1]]);
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn lines_only_redis_has_are_saved_once_and_the_deleted_are_not() {
        use crate::saved_lines::{copy_rooms, Copied};

        let desk = Desk::wide("cpy").await;
        for channel in ["plans", "gone"] {
            assert_eq!(desk.add(channel, "text").await, 201);
        }
        let (pool, redis) = (&desk.rig.pool, &desk.rig.redis);
        let plans = desk.room("plans");
        let (me, stranger) = (desk.user.to_string(), Uuid::from_u128(rand::random()).to_string());
        let quote = r#"{"id":"1-0","from":"bob","text":"hi","verified":false,"images":0}"#;
        let badge = r##"[{"name":"cats","badge":"CAT","color":"#ffffff"}]"##;
        let (image, second, clip) = (Uuid::from_u128(7).to_string(), Uuid::from_u128(8).to_string(), format!("{},{}", Uuid::from_u128(9), Uuid::from_u128(10)));
        let full = [("from", "ann"), ("text", "look @bob"), ("v", "1"), ("uid", me.as_str()), ("g", badge), ("img", &image), ("imgs", &second), ("vid", &clip), ("r", quote), ("m", "bob")];
        let first = say_in(redis, &plans, &full).await;
        let left = say_in(redis, &plans, &[("from", "cat"), ("text", "account gone"), ("v", "1"), ("uid", &stranger)]).await;
        let mut ids = vec![first.clone(), left.clone()];
        for n in 0..240 {
            ids.push(say_in(redis, &plans, &[("from", "bob"), ("text", format!("line {n}").as_str()), ("v", "0")]).await);
        }
        let deleted = ids.remove(120);
        assert_eq!(desk.delete(format!("channels/plans/messages/{deleted}")).await, 204);
        let orphan = say_in(redis, &desk.room("gone"), &[("from", "bob"), ("text", "words"), ("v", "0")]).await;
        let rooms = rooms_of(pool, &desk.server).await;
        assert_eq!(desk.remove("gone").await, 204);

        let (mut one, mut two) = (Copied::new(), Copied::new());
        let late = ids[200].clone();
        let (a, b, gone) = tokio::join!(copy_rooms(pool, redis, &rooms, &mut one), copy_rooms(pool, redis, &rooms, &mut two), desk.delete(format!("channels/plans/messages/{late}")));
        assert!(a.is_ok() && b.is_ok(), "two at once do no harm");
        assert_eq!(gone, 204);
        ids.retain(|id| *id != late);
        let kept: Vec<(String, i64)> =
            sqlx::query_as("SELECT id, (EXTRACT(EPOCH FROM at) * 1000)::bigint FROM chat_lines WHERE channel = $1 ORDER BY at, seq").bind(desk.key("plans").await).fetch_all(pool).await.unwrap();
        assert_eq!(kept.iter().map(|(id, _)| id.clone()).collect::<Vec<_>>(), ids, "every line once, in order, the deleted ones not");
        assert!(kept.iter().all(|(id, at)| id_parts(id).0 == *at as u64), "with their own times");
        assert!(desk.rows(&orphan).await.is_empty(), "a deleted channel's stream is left alone");

        let (_, _, live) = latest_of(&desk.rig, &format!("/chat/{plans}/around/{first}"), None).await;
        let again = say_in(redis, &plans, &[("from", "bob"), ("text", "newest"), ("v", "0")]).await;
        assert!(matches!(copy_rooms(pool, redis, &rooms, &mut one).await, Ok(1)), "only the new line");
        assert_eq!(desk.rows(&again).await, [plans.clone()]);
        assert!(matches!(copy_rooms(pool, redis, &rooms, &mut one).await, Ok(0)));
        let _: () = redis.clone().del(room_key(&plans)).await.unwrap();
        let (_, _, saved) = latest_of(&desk.rig, &format!("/chat/{plans}/around/{first}"), None).await;
        for part in ["from", "text", "verified", "groups", "image", "images", "video", "reply", "mentions", "at"] {
            assert_eq!(saved["lines"][0][part], live["lines"][0][part], "{part}");
        }
        let account: Option<Uuid> = sqlx::query_scalar("SELECT user_id FROM chat_lines WHERE channel = $1 AND id = $2").bind(desk.key("plans").await).bind(&left).fetch_one(pool).await.unwrap();
        assert_eq!(account, None, "a line of an account that is gone is saved without it");
        desk.close().await;
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn a_line_the_database_was_too_slow_for_is_saved_after_all() {
        use sqlx::Connection;
        let desk = Desk::wide("slw").await;
        let mut other = apart().await;
        let mut slow = other.begin().await.unwrap();
        sqlx::query("SELECT 1 FROM users WHERE id = $1 FOR UPDATE").bind(desk.user).execute(&mut *slow).await.unwrap();
        let asked = Instant::now();
        let said = rt_ask(&desk.rig, &desk.room("general"), &desk.cookie, a_line("words")).await;
        assert_eq!(said["type"], "ack", "{said}");
        let took = asked.elapsed();
        assert!(took < Duration::from_millis(1500), "the sender does not wait for the save: {took:?}");
        let id = said["id"].as_str().unwrap();
        real_pause(2300).await;
        assert!(desk.rows(id).await.is_empty(), "the first try ran out of time");
        slow.rollback().await.unwrap();
        for _ in 0..40 {
            if !desk.rows(id).await.is_empty() {
                break;
            }
            soon().await;
        }
        assert_eq!(desk.rows(id).await, [desk.room("general")]);
        desk.close().await;
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn a_preview_reads_the_saved_lines_and_never_writes_one() {
        if std::env::var_os("PREVIEW_FRESH_PROCESS").is_none() {
            let name = "chat::tests::a_preview_reads_the_saved_lines_and_never_writes_one";
            let run = std::process::Command::new(std::env::current_exe().unwrap()).args(["--exact", name, "--ignored", "--nocapture"]).env("PREVIEW_FRESH_PROCESS", "1").output().unwrap();
            let said = format!("{}{}", String::from_utf8_lossy(&run.stdout), String::from_utf8_lossy(&run.stderr));
            assert!(run.status.success() && said.contains("1 passed"), "{said}");
            return;
        }
        crate::slots::install_prefix("slot:beta:").unwrap();
        let desk = Desk::open("prv").await;
        let room = desk.room("general");
        let live_key = room_key(&room);
        let url = std::env::var("REDIS_URL").unwrap_or_else(|_| "redis://127.0.0.1:6379/15".into());
        let mut live = redis::Client::open(url).unwrap().get_multiplexed_async_connection().await.unwrap();
        let from_live: String = live.xadd(&live_key, "*", &[("from", "ann"), ("text", "said on live"), ("v", "0")]).await.unwrap();
        history::store(&desk.rig.pool, &room, &from_live, ("ann", None), "said on live", None, (None, None), false, &[], None, &[]).await.unwrap();
        let saved = async || sqlx::query_scalar::<_, String>("SELECT id FROM chat_lines WHERE channel = $1").bind(&room).fetch_all(&desk.rig.pool).await.unwrap();

        let said = rt_ask(&desk.rig, &room, &desk.cookie, a_line("said on the preview")).await;
        assert_eq!(said["type"], "ack", "{said}");
        let here = said["id"].as_str().unwrap().to_owned();
        soon().await;
        let rooms = rooms_of(&desk.rig.pool, &desk.server).await;
        let copied = crate::saved_lines::copy_rooms(&desk.rig.pool, &desk.rig.redis, &rooms, &mut Default::default()).await;
        assert!(matches!(copied, Ok(0)));
        assert_eq!(saved().await, [from_live.clone()], "neither the send nor the copy saves it");
        let [latest, _, _, page] = desk.reads("general").await;
        assert_eq!((&latest, &page), (&vec![from_live.clone(), here.clone()], &vec![from_live.clone(), here.clone()]), "live's saved lines and its own");

        let delete = |id: &str| desk.delete(format!("channels/general/messages/{id}"));
        assert_eq!(delete(&from_live).await, 409, "a live line is not a preview's to delete");
        history::store(&desk.rig.pool, &room, &here, ("ann", None), "live's own line with the same id", None, (None, None), false, &[], None, &[]).await.unwrap();
        assert_eq!(delete(&here).await, 204, "its own line is");
        let mut left = saved().await;
        left.sort();
        assert_eq!(left, [from_live.clone(), here], "and no saved line went with it");
        let there: StreamRangeReply = live.xrange_all(&live_key).await.unwrap();
        assert_eq!(there.ids.len(), 1, "live's redis is as it was");
        let _: () = live.del(&live_key).await.unwrap();
        sqlx::query("DELETE FROM chat_lines WHERE channel = $1").bind(&room).execute(&desk.rig.pool).await.unwrap();
        desk.close().await;
    }

    #[tokio::test]
    #[ignore]
    async fn the_latest_lines_come_over_http_with_the_sockets_rules() {
        use crate::auth::tests::row;

        let rig = rig().await;
        let run = std::process::id();
        let ann_name = format!("ann{run}");
        let ann = row(&rig.pool, &ann_name, Some("ann-hash")).await;
        sqlx::query("UPDATE users SET avatar_at = to_timestamp(1690000000) WHERE id = $1").bind(ann).execute(&rig.pool).await.unwrap();
        let uid = ann.to_string();
        let server = format!("srv{run}");
        sqlx::query("INSERT INTO groups (name, badge, color, created_by_id) VALUES ($1, 'S', '#ffffff', $2)").bind(&server).bind(ann).execute(&rig.pool).await.unwrap();
        for (i, channel) in ["general", "staff", "lounge", "quiet"].iter().enumerate() {
            sqlx::query("INSERT INTO channels (server, name, created_by_id, position, kind, home) VALUES ($1, $2, $3, $4, 'text', $5)")
                .bind(&server)
                .bind(channel)
                .bind(ann)
                .bind(i as i32)
                .bind(i == 0)
                .execute(&rig.pool)
                .await
                .unwrap();
        }
        let room = format!("{server}/lounge");
        let one = say_in(&rig.redis, &room, &[("from", ann_name.as_str()), ("text", "one"), ("v", "1"), ("uid", uid.as_str())]).await;
        let gone = say_in(&rig.redis, &room, &[("from", "bob"), ("text", "deleted"), ("v", "0")]).await;
        let two = say_in(&rig.redis, &room, &[("from", "bob"), ("text", "two"), ("v", "0")]).await;
        remove_line(held_by_name(&rig.pool, &room).await, &mut rig.redis.clone(), &gone, &[]).await.unwrap();
        reactions::set_line(&rig.pool, &room, &one, ann, "🔥", true).await.unwrap();

        let (status, cache, answer) = latest_of(&rig, &format!("/chat/{room}/before"), None).await;
        assert_eq!(status, 200, "{answer}");
        assert_eq!(cache, crate::media::PRIVATE_CACHE, "no shared cache may keep a line a moderator then deletes");
        assert_eq!(ids_of(&answer), vec![one.clone(), two.clone()], "oldest first, the deleted line not among them");
        let first = &answer["lines"][0];
        assert_eq!(first["avatar"], 1690000000, "the faces ride along");
        assert_eq!(first["reactions"][0]["emoji"], "🔥");
        assert_eq!(first["reactions"][0]["count"], 1);
        assert!(first["reactions"][0].get("me").is_none(), "nobody asked, so nothing is theirs");
        assert!(first.get("user_id").is_none(), "an account's id never leaves");

        let ann_cookie = cookie_of(&rig.pool, ann, &ann_name).await;
        let (_, _, theirs) = latest_of(&rig, &format!("/chat/{room}/before"), Some(&ann_cookie)).await;
        assert_eq!(theirs["lines"][0]["reactions"][0]["me"], true, "the login's own reaction is marked as the socket marked it");

        let (status, _, older) = latest_of(&rig, &format!("/chat/{room}/before?id={two}"), None).await;
        assert_eq!((status, ids_of(&older)), (200, vec![one.clone()]), "an id still pages back");
        assert_eq!(latest_of(&rig, &format!("/chat/{room}/before?id=garbage"), None).await.0, 400);
        let (status, cache, newer) = latest_of(&rig, &format!("/chat/{room}/after?id={one}"), Some(&ann_cookie)).await;
        assert_eq!((status, cache.as_str(), ids_of(&newer).first()), (200, "private, no-store", Some(&two)), "an id pages on, oldest first");
        assert_eq!(latest_of(&rig, &format!("/chat/{room}/after?id=garbage"), None).await.0, 400);
        assert_eq!(latest_of(&rig, &format!("/chat/{room}/after"), None).await.0, 400);
        let (status, _, empty) = latest_of(&rig, &format!("/chat/{server}/quiet/before"), None).await;
        assert_eq!((status, ids_of(&empty).len()), (200, 0), "a channel with nothing said is empty, not missing");

        let staffers: Uuid = sqlx::query_scalar("INSERT INTO roles (group_name, name, color) VALUES ($1, 'staffers', '#ffffff') RETURNING id")
            .bind(&server)
            .fetch_one(&rig.pool)
            .await
            .unwrap();
        sqlx::query("INSERT INTO channel_roles (server, channel, role_id) VALUES ($1, 'staff', $2)").bind(&server).bind(staffers).execute(&rig.pool).await.unwrap();
        let cy_name = format!("cy{run}");
        let cy = row(&rig.pool, &cy_name, Some("cy-hash")).await;
        sqlx::query("INSERT INTO memberships (name, group_name, user_id) VALUES ($1, $2, $3)").bind(&cy_name).bind(&server).bind(cy).execute(&rig.pool).await.unwrap();
        let cy_cookie = cookie_of(&rig.pool, cy, &cy_name).await;
        let secret = say_in(&rig.redis, &format!("{server}/staff"), &[("from", ann_name.as_str()), ("text", "staff only"), ("v", "1"), ("uid", uid.as_str())]).await;
        let open = say_in(&rig.redis, &format!("{server}/general"), &[("from", "bob"), ("text", "hi all"), ("v", "0")]).await;

        let (status, _, answer) = latest_of(&rig, &format!("/chat/{server}/general/before"), None).await;
        assert_eq!((status, ids_of(&answer)), (200, vec![open]), "an open channel is anyone's to read, logged in or not");
        let (status, _, answer) = latest_of(&rig, &format!("/chat/{server}/staff/before"), None).await;
        assert_eq!((status, answer["error"].as_str()), (404, Some("no such channel")), "a kept channel is not there for a stranger");
        assert!(ids_of(&answer).is_empty());
        let (status, _, answer) = latest_of(&rig, &format!("/chat/{server}/staff/before"), Some(&cy_cookie)).await;
        assert_eq!((status, answer["error"].as_str()), (404, Some("no such channel")), "nor for a member without the role");
        let after = format!("/chat/{server}/staff/after?id=1-0");
        for cookie in [None, Some(cy_cookie.as_str())] {
            let (status, _, answer) = latest_of(&rig, &after, cookie).await;
            assert_eq!((status, answer["error"].as_str()), (404, Some("no such channel")), "and its newer lines are kept the same way");
        }
        sqlx::query("INSERT INTO role_members (user_id, role_id) VALUES ($1, $2)").bind(cy).bind(staffers).execute(&rig.pool).await.unwrap();
        let (status, _, answer) = latest_of(&rig, &format!("/chat/{server}/staff/before"), Some(&cy_cookie)).await;
        assert_eq!((status, ids_of(&answer)), (200, vec![secret.clone()]), "with the role it reads as the socket would");
        assert_eq!(ids_of(&latest_of(&rig, &after, Some(&cy_cookie)).await.2), vec![secret]);
        assert_eq!(latest_of(&rig, &format!("/chat/{server}/nope/before"), None).await.0, 404);
    }

    type Client = tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>;

    async fn socket(rig: &Rig, room: &str, hello: serde_json::Value) -> Client {
        use futures_util::SinkExt;
        let (mut ws, _) = tokio_tungstenite::connect_async(format!("ws://{}/chat/{room}", rig.addr)).await.unwrap();
        ws.send(tokio_tungstenite::tungstenite::Message::text(hello.to_string())).await.unwrap();
        ws
    }

    async fn heard(ws: &mut Client, within: Duration) -> Vec<serde_json::Value> {
        use futures_util::StreamExt;
        let mut frames = Vec::new();
        let until = tokio::time::Instant::now() + within;
        while let Ok(Some(Ok(frame))) = tokio::time::timeout_at(until, ws.next()).await {
            if let tokio_tungstenite::tungstenite::Message::Text(text) = frame {
                let frame: serde_json::Value = serde_json::from_str(&text).unwrap();
                if frame["type"] != "count" {
                    frames.push(frame);
                }
            }
        }
        frames
    }

    fn texts(frames: &[serde_json::Value]) -> Vec<&str> {
        frames.iter().filter(|f| f["type"] == "message").map(|f| f["text"].as_str().unwrap_or("")).collect()
    }

    #[tokio::test]
    #[ignore]
    async fn a_socket_sends_no_history_and_fills_the_gap_after_its_since() {
        use futures_util::SinkExt;

        use crate::auth::tests::row;

        let rig = rig().await;
        let run = std::process::id();
        let server = format!("gap{run}");
        let owner = row(&rig.pool, &format!("gapowner{run}"), Some("h")).await;
        sqlx::query("INSERT INTO groups (name, badge, color, created_by_id) VALUES ($1, 'G', '#ffffff', $2)").bind(&server).bind(owner).execute(&rig.pool).await.unwrap();
        sqlx::query("INSERT INTO channels (server, name, created_by_id, position, kind, home) VALUES ($1, 'general', $2, 0, 'text', true)").bind(&server).bind(owner).execute(&rig.pool).await.unwrap();
        let room = format!("{server}/general");
        let line = |text: &'static str| [("from", "bob"), ("text", text), ("v", "0")];
        let half = Duration::from_millis(500);
        let ready = |f: &serde_json::Value| f["type"] == "ready";
        let error = |f: &serde_json::Value| f["type"] == "error";
        let d = |f: &serde_json::Value| f["text"] == "d";
        let a = say_in(&rig.redis, &room, &line("a")).await;
        say_in(&rig.redis, &room, &line("b")).await;
        say_in(&rig.redis, &room, &line("c")).await;

        let mut plain = socket(&rig, &room, serde_json::json!({ "type": "hello" })).await;
        let first = heard_and_after(&mut plain, "the room opens", ready, half).await;
        assert_eq!(first.len(), 1, "no history on the socket: the lines are the http answer's");
        assert_eq!(first[0]["type"], "ready");

        let mut caught = socket(&rig, &room, serde_json::json!({ "type": "hello", "since": a })).await;
        let frames = heard_and_after(&mut caught, "the gap is filled", |f| f["text"] == "c", half).await;
        assert_eq!(frames[0]["type"], "ready");
        assert!(frames.iter().all(|f| f["type"] != "history"));
        assert_eq!(texts(&frames), vec!["b", "c"], "what came after the snapshot's last line, once each and in order");

        let mut reader = socket(&rig, &room, serde_json::json!({ "type": "hello" })).await;
        assert_eq!(heard_and_after(&mut reader, "the room opens to a reader", ready, half).await, vec![serde_json::json!({ "type": "ready", "reader": true })], "no login reads");

        say_in(&rig.redis, &room, &line("d")).await;
        assert_eq!(texts(&heard_and_after(&mut caught, "a live line", d, Duration::from_millis(1500)).await), vec!["d"], "a live line after the fill comes once");
        assert_eq!(texts(&heard_and_after(&mut plain, "a live line", d, half).await), vec!["d"]);
        assert_eq!(texts(&heard_and_after(&mut reader, "a live line", d, half).await), vec!["d"], "a reader hears the room live");

        reader.send(tokio_tungstenite::tungstenite::Message::text(r#"{"type":"say","text":"hi"}"#)).await.unwrap();
        let refused = heard_and_after(&mut reader, "a reader is refused", error, half).await;
        assert_eq!(refused, vec![serde_json::json!({ "type": "error", "error": LOG_IN })], "a reader cannot talk");
        reader.send(tokio_tungstenite::tungstenite::Message::text(format!(r#"{{"type":"react","id":"{a}","emoji":"🔥","on":true}}"#))).await.unwrap();
        let refused = heard_and_after(&mut reader, "a reader is refused", error, half).await;
        assert_eq!(refused[0]["error"], reactions::LOG_IN, "nor react");
        let kept: Vec<StreamId> = rig.redis.clone().xrange_all::<_, StreamRangeReply>(room_key(&room)).await.unwrap().ids;
        assert_eq!(kept.len(), 4, "the reader's say was never kept");

        let mut odd = socket(&rig, &room, serde_json::json!({ "type": "hello", "since": "garbage" })).await;
        let frames = heard_and_after(&mut odd, "the room opens", ready, half).await;
        assert_eq!(frames.len(), 1, "a since that is no id fills nothing");
        assert_eq!(frames[0]["type"], "ready");
        sqlx::query("DELETE FROM groups WHERE name = $1").bind(&server).execute(&rig.pool).await.unwrap();
        sqlx::query("DELETE FROM users WHERE id = $1").bind(owner).execute(&rig.pool).await.unwrap();
    }

    #[tokio::test]
    #[ignore]
    async fn a_slow_reader_of_every_channel_is_told_what_it_missed() {
        use futures_util::StreamExt;

        use crate::auth::tests::row;

        const SAID: usize = 8000;
        let rig = rig().await;
        let run = std::process::id();
        let server = format!("slow{run}");
        let owner_name = format!("slowowner{run}");
        let owner = row(&rig.pool, &owner_name, Some("h")).await;
        sqlx::query("INSERT INTO groups (name, badge, color, created_by_id) VALUES ($1, 'S', '#ffffff', $2)").bind(&server).bind(owner).execute(&rig.pool).await.unwrap();
        sqlx::query("INSERT INTO channels (server, name, created_by_id, position, kind, home) VALUES ($1, 'general', $2, 0, 'text', true)").bind(&server).bind(owner).execute(&rig.pool).await.unwrap();
        let room = format!("{server}/general");
        let cookie = cookie_of(&rig.pool, owner, &owner_name).await;

        let mut ask = tokio_tungstenite::tungstenite::client::IntoClientRequest::into_client_request(format!("ws://{}/chat/{server}/{EVERY_CHANNEL}", rig.addr)).unwrap();
        ask.headers_mut().insert("cookie", cookie.parse().unwrap());
        let (mut ws, _) = tokio_tungstenite::connect_async(ask).await.unwrap();
        futures_util::SinkExt::send(&mut ws, tokio_tungstenite::tungstenite::Message::text(r#"{"type":"hello"}"#)).await.unwrap();
        let joined = tokio::time::timeout(Duration::from_secs(5), ws.next()).await.expect("the count of a join").unwrap().unwrap();
        assert!(joined.to_text().unwrap().contains("count"), "{joined}");

        let pad = "x".repeat(1400);
        let mut sent = 0;
        while sent < SAID {
            let mut pipe = redis::pipe();
            for n in sent..sent + 100 {
                pipe.xadd(room_key(&room), "*", &[("from", "bob"), ("text", format!("{n} {pad}").as_str()), ("v", "0")]).ignore();
            }
            let _: () = pipe.query_async(&mut rig.redis.clone()).await.unwrap();
            sent += 100;
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        tokio::time::sleep(Duration::from_secs(1)).await;

        let mut got: Vec<usize> = Vec::new();
        let mut missed = 0;
        while got.last() != Some(&(SAID - 1)) {
            let frame = tokio::time::timeout(Duration::from_secs(8), ws.next()).await.expect("the last line arrives").unwrap().unwrap();
            let tokio_tungstenite::tungstenite::Message::Text(text) = frame else { continue };
            let frame: serde_json::Value = serde_json::from_str(&text).unwrap();
            match frame["type"].as_str() {
                Some("message") => got.push(frame["text"].as_str().unwrap().split(' ').next().unwrap().parse().unwrap()),
                Some("error") => {
                    let said = frame["error"].as_str().unwrap();
                    missed += said.strip_prefix("missed ").and_then(|s| s.strip_suffix(" lines")).unwrap_or_else(|| panic!("{said}")).parse::<usize>().unwrap();
                }
                _ => {}
            }
        }
        println!("{} lines arrived, {missed} missed", got.len());
        let _: () = rig.redis.clone().del(room_key(&room)).await.unwrap();
        sqlx::query("DELETE FROM groups WHERE name = $1").bind(&server).execute(&rig.pool).await.unwrap();
        sqlx::query("DELETE FROM users WHERE id = $1").bind(owner).execute(&rig.pool).await.unwrap();

        assert!(missed > 0, "a paused reader had all {} lines queued for it", got.len());
        assert_eq!(got.len() + missed, SAID, "every line arrives or is counted as missed");
        assert!(got.windows(2).all(|w| w[0] < w[1]), "in order, once each");
    }

    struct Club {
        rig: Rig,
        api: SocketAddr,
        name: String,
        staffers: Uuid,
        others: Uuid,
        cookies: HashMap<&'static str, String>,
        names: HashMap<&'static str, String>,
    }

    #[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
    enum Kind {
        One,
        Every,
        RtOne,
        RtEvery,
    }

    const KINDS: [Kind; 4] = [Kind::One, Kind::Every, Kind::RtOne, Kind::RtEvery];

    async fn club(tag: &str) -> Club {
        club_on(rig().await, tag).await
    }

    async fn club_on(rig: Rig, tag: &str) -> Club {
        use crate::auth::tests::row;

        let shield = crate::shield::Config::default();
        let state = crate::test_state(rig.pool.clone(), shield).await;
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let api = listener.local_addr().unwrap();
        let app = crate::groups::routes().merge(crate::group_mod::routes()).merge(crate::auth::routes()).with_state(state);
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let run = std::process::id();
        let name = format!("{tag}{run}");
        let mut cookies = HashMap::new();
        let mut names = HashMap::new();
        let mut ids = HashMap::new();
        for who in ["owner", "ann", "bob", "cy", "dee"] {
            let login = format!("{who}{tag}{run}");
            let id = row(&rig.pool, &login, Some("h")).await;
            cookies.insert(who, cookie_of(&rig.pool, id, &login).await);
            names.insert(who, login);
            ids.insert(who, id);
        }
        sqlx::query("INSERT INTO groups (name, badge, color, created_by_id) VALUES ($1, 'C', '#ffffff', $2)").bind(&name).bind(ids["owner"]).execute(&rig.pool).await.unwrap();
        for (i, channel) in ["general", "staff", "lounge"].iter().enumerate() {
            sqlx::query("INSERT INTO channels (server, name, created_by_id, position, kind, home) VALUES ($1, $2, $3, $4, 'text', $5)")
                .bind(&name)
                .bind(channel)
                .bind(ids["owner"])
                .bind(i as i32)
                .bind(i == 0)
                .execute(&rig.pool)
                .await
                .unwrap();
        }
        for (who, id) in &ids {
            sqlx::query("INSERT INTO memberships (name, group_name, user_id, owner) VALUES ($1, $2, $3, $4)").bind(&names[who]).bind(&name).bind(id).bind(*who == "owner").execute(&rig.pool).await.unwrap();
        }
        let mut roles = Vec::new();
        for (role, holders) in [("staffers", vec!["ann", "bob"]), ("others", vec!["cy"])] {
            let id: Uuid = sqlx::query_scalar("INSERT INTO roles (group_name, name, color) VALUES ($1, $2, '#ffffff') RETURNING id").bind(&name).bind(role).fetch_one(&rig.pool).await.unwrap();
            sqlx::query("INSERT INTO channel_roles (server, channel, role_id) VALUES ($1, 'staff', $2)").bind(&name).bind(id).execute(&rig.pool).await.unwrap();
            for who in holders {
                sqlx::query("INSERT INTO role_members (user_id, role_id) VALUES ($1, $2)").bind(ids[who]).bind(id).execute(&rig.pool).await.unwrap();
            }
            roles.push(id);
        }
        Club { rig, api, name, staffers: roles[0], others: roles[1], cookies, names }
    }

    impl Club {
        async fn act_as(&self, who: &str, method: &str, path: &str, body: serde_json::Value) {
            let url = format!("http://{}/api/groups/{}{path}", self.api, self.name);
            let res = reqwest::Client::new().request(method.parse().unwrap(), url).header("cookie", &self.cookies[who]).json(&body).send().await.unwrap();
            let status = res.status();
            assert!(status.is_success(), "{method} {path}: {status} {}", res.text().await.unwrap_or_default());
        }

        async fn act(&self, method: &str, path: &str, body: serde_json::Value) {
            self.act_as("owner", method, path, body).await;
        }

        async fn open(&self, kind: Kind, who: &str, channel: &str) -> Client {
            use futures_util::SinkExt;
            use tokio_tungstenite::tungstenite::{client::IntoClientRequest, Message};
            let path = match kind {
                Kind::One => format!("/chat/{}/{channel}", self.name),
                Kind::Every => format!("/chat/{}/{EVERY_CHANNEL}", self.name),
                Kind::RtOne | Kind::RtEvery => "/rt".to_owned(),
            };
            let mut ask = format!("ws://{}{path}", self.rig.addr).into_client_request().unwrap();
            ask.headers_mut().insert("cookie", self.cookies[who].parse().unwrap());
            let (mut ws, _) = tokio_tungstenite::connect_async(ask).await.unwrap();
            ws.send(Message::text(r#"{"type":"hello"}"#)).await.unwrap();
            if let Some(topic) = self.topic(kind, channel) {
                ws.send(Message::text(serde_json::json!({ "type": "sub", "rev": 1, "topics": [topic] }).to_string())).await.unwrap();
            }
            ws
        }

        fn topic(&self, kind: Kind, channel: &str) -> Option<String> {
            match kind {
                Kind::RtOne => Some(format!("chat:{}/{channel}", self.name)),
                Kind::RtEvery => Some(format!("chat:{}/{EVERY_CHANNEL}", self.name)),
                _ => None,
            }
        }

        async fn open_all(&self, who: &str, channel: &str) -> Vec<(Kind, Client)> {
            let mut open = Vec::new();
            for kind in KINDS {
                open.push((kind, self.open(kind, who, channel).await));
            }
            for (kind, ws) in &mut open {
                let first = match kind {
                    Kind::One => "ready",
                    Kind::Every => "count",
                    Kind::RtOne | Kind::RtEvery => "subbed",
                };
                heard_until(ws, &format!("{kind:?} opens"), |f| f["type"] == first).await;
            }
            open
        }

        async fn say(&self, channel: &str, text: &str) -> String {
            let room = format!("{}/{channel}", self.name);
            say_in(&self.rig.redis, &room, &[("from", "bob"), ("text", text), ("v", "0")]).await
        }

        async fn stir(&self, channel: &str, text: &str) -> String {
            let room = format!("{}/{channel}", self.name);
            let id = self.say(channel, text).await;
            let fields = [("l", id.as_str()), ("e", "🔥"), ("w", "bob"), ("on", "1")];
            let _: String = self.rig.redis.clone().xadd(react_key(&room), "*", &fields).await.unwrap();
            publish_embed(&mut self.rig.redis.clone(), &room, &id, None).await.unwrap();
            let _: String = self.rig.redis.clone().xadd(react_key(&room), "*", &[("del", id.as_str())]).await.unwrap();
            id
        }

        fn about(&self, frame: &serde_json::Value, kind: Kind, channel: &str) -> bool {
            match kind {
                Kind::One => true,
                Kind::Every => frame["channel"] == channel,
                Kind::RtOne | Kind::RtEvery => frame["topic"] == format!("chat:{}/{channel}", self.name),
            }
        }

        fn notice(&self, kind: Kind, channel: &str, gone: bool) -> Option<serde_json::Value> {
            let error = |words: &str| serde_json::json!({ "type": "error", "error": words });
            let refused = |words: &str| {
                let topic = self.topic(kind, channel).unwrap();
                serde_json::json!({ "type": "subbed", "rev": 1, "topics": [], "refused": [{ "topic": topic, "error": words }], "evicted": [] })
            };
            match kind {
                Kind::One => Some(error("no such channel")),
                Kind::RtOne => Some(refused("no such channel")),
                Kind::Every if gone => Some(error("not a server")),
                Kind::RtEvery if gone => Some(refused("not a server")),
                Kind::Every | Kind::RtEvery => None,
            }
        }

        async fn ends(&self, who: &str, channel: &str, gone: bool, change: impl std::future::Future<Output = ()>) -> Vec<(Kind, Client)> {
            let mut open = self.open_all(who, channel).await;
            let id = self.stir(channel, "before").await;
            for (kind, ws) in &mut open {
                let frames = heard_until(ws, &format!("{kind:?} hears the channel first"), |f| f["type"] == "delete" && f["id"] == id.as_str()).await;
                let mine: Vec<serde_json::Value> = frames.into_iter().filter(|f| self.about(f, *kind, channel)).collect();
                assert_eq!(texts(&mine), vec!["before"], "{kind:?} hears the channel first: {mine:?}");
            }
            change.await;
            for (kind, ws) in &mut open {
                if let Some(notice) = self.notice(*kind, channel, gone) {
                    heard_until(ws, &format!("{kind:?} is told that {channel} ended"), |f| *f == notice).await;
                }
            }
            let until = tokio::time::Instant::now() + PATIENCE;
            loop {
                self.stir(channel, "after").await;
                let mut hearing = Vec::new();
                for (kind, ws) in &mut open {
                    let told = self.notice(*kind, channel, gone).is_some();
                    let frames = every_frame(ws, Duration::from_millis(500)).await;
                    assert!(told || frames.iter().all(|f| f["type"] != "error" && f["type"] != "subbed"), "{channel}: {kind:?} was told {frames:?}");
                    let after = frames.iter().filter(|f| self.about(f, *kind, channel)).count();
                    assert!(!told || after == 0, "{channel}: {kind:?} was told, and still hears {after} frames of the channel");
                    if after > 0 {
                        hearing.push(*kind);
                    }
                }
                if hearing.is_empty() {
                    return open;
                }
                assert!(tokio::time::Instant::now() < until, "{channel}: {hearing:?} still hear the channel");
            }
        }

        async fn done(self) {
            sqlx::query("DELETE FROM groups WHERE name = $1").bind(&self.name).execute(&self.rig.pool).await.unwrap();
            sqlx::query("DELETE FROM users WHERE name = ANY($1)").bind(self.names.values().cloned().collect::<Vec<_>>()).execute(&self.rig.pool).await.unwrap();
        }
    }

    const PATIENCE: Duration = Duration::from_secs(60);

    async fn in_the_end<T, E: std::fmt::Debug, F: std::future::Future<Output = Result<T, E>>>(what: &str, ask: impl Fn() -> F) -> T {
        let until = tokio::time::Instant::now() + PATIENCE;
        loop {
            match ask().await {
                Ok(got) => return got,
                Err(e) => assert!(tokio::time::Instant::now() < until, "{what}: {e:?}"),
            }
        }
    }

    async fn heard_until(ws: &mut Client, what: &str, last: impl Fn(&serde_json::Value) -> bool) -> Vec<serde_json::Value> {
        use futures_util::StreamExt;
        let mut frames = Vec::new();
        let until = tokio::time::Instant::now() + PATIENCE;
        while let Ok(Some(Ok(frame))) = tokio::time::timeout_at(until, ws.next()).await {
            let tokio_tungstenite::tungstenite::Message::Text(text) = frame else { continue };
            let frame: serde_json::Value = serde_json::from_str(&text).unwrap();
            let done = last(&frame);
            frames.push(frame);
            if done {
                return frames;
            }
        }
        panic!("{what}: only {frames:?}");
    }

    async fn heard_and_after(ws: &mut Client, what: &str, last: impl Fn(&serde_json::Value) -> bool, after: Duration) -> Vec<serde_json::Value> {
        let mut frames = heard_until(ws, what, last).await;
        frames.retain(|f| f["type"] != "count");
        frames.extend(heard(ws, after).await);
        frames
    }

    async fn every_frame(ws: &mut Client, within: Duration) -> Vec<serde_json::Value> {
        use futures_util::StreamExt;
        let mut frames = Vec::new();
        let until = tokio::time::Instant::now() + within;
        while let Ok(Some(Ok(frame))) = tokio::time::timeout_at(until, ws.next()).await {
            if let tokio_tungstenite::tungstenite::Message::Text(text) = frame {
                frames.push(serde_json::from_str(&text).unwrap());
            }
        }
        frames
    }

    #[tokio::test]
    #[ignore]
    async fn open_sockets_follow_a_role_taken_away() {
        let c = club("unheld").await;
        let path = format!("/roles/{}/members/{}", c.staffers, c.names["ann"]);
        let open = c.ends("ann", "staff", false, c.act("DELETE", &path, serde_json::json!({}))).await;
        c.say("lounge", "still here").await;
        for (kind, mut ws) in open.into_iter().filter(|(kind, _)| matches!(kind, Kind::Every | Kind::RtEvery)) {
            let frames = heard_until(&mut ws, &format!("{kind:?} hears the other channels"), |f| f["text"] == "still here").await;
            assert_eq!(texts(&frames), vec!["still here"], "{kind:?}: only the lost channel ends");
        }
        c.done().await;
    }

    #[tokio::test]
    #[ignore]
    async fn open_sockets_follow_a_kick() {
        let c = club("kick").await;
        c.ends("ann", "staff", false, c.act("POST", "/kick", serde_json::json!({ "name": c.names["ann"] }))).await;
        c.done().await;
    }

    #[tokio::test]
    #[ignore]
    async fn open_sockets_follow_a_channel_limited_to_roles() {
        let c = club("limit").await;
        c.ends("cy", "lounge", false, c.act("PUT", "/channels/lounge/roles", serde_json::json!({ "roles": [c.staffers] }))).await;
        c.done().await;
    }

    #[tokio::test]
    #[ignore]
    async fn open_sockets_follow_a_ban_and_a_leave() {
        let c = club("banleave").await;
        c.ends("ann", "staff", false, c.act("POST", "/ban", serde_json::json!({ "name": c.names["ann"] }))).await;
        c.ends("bob", "staff", false, c.act_as("bob", "POST", "/leave", serde_json::json!({}))).await;
        c.done().await;
    }

    #[tokio::test]
    #[ignore]
    async fn open_sockets_follow_a_role_deleted_or_with_less_say() {
        let c = club("role").await;
        c.ends("ann", "staff", false, c.act("DELETE", &format!("/roles/{}", c.staffers), serde_json::json!({}))).await;
        sqlx::query("UPDATE roles SET perms = $2 WHERE id = $1").bind(c.others).bind(crate::group_mod::CHANNELS).execute(&c.rig.pool).await.unwrap();
        let (kept,): (Uuid,) = sqlx::query_as("INSERT INTO roles (group_name, name, color) VALUES ($1, 'inner', '#ffffff') RETURNING id").bind(&c.name).fetch_one(&c.rig.pool).await.unwrap();
        sqlx::query("INSERT INTO channel_roles (server, channel, role_id) VALUES ($1, 'lounge', $2)").bind(&c.name).bind(kept).execute(&c.rig.pool).await.unwrap();
        let less = serde_json::json!({ "name": "others", "color": "#ffffff", "perms": {}, "channels": ["staff"] });
        c.ends("cy", "lounge", false, c.act("PUT", &format!("/roles/{}", c.others), less)).await;
        c.done().await;
    }

    async fn a_channel_that_lost_its_roles(public: bool) {
        let c = club_on(rig_of(true).await, if public { "lastpub" } else { "lastpriv" }).await;
        sqlx::query("UPDATE groups SET public = $2 WHERE name = $1").bind(&c.name).bind(public).execute(&c.rig.pool).await.unwrap();
        let line = "1700000000000-0";
        let key = format!("{}/staff", c.name);
        history::store(&c.rig.pool, &key, line, ("bob", None), "zebracrossing", None, (None, None), false, &[], None, &[]).await.unwrap();
        let mut wrong = Vec::new();
        let mut check = async |when: &str, sees: &[&str]| {
            for who in ["owner", "ann", "bob", "cy", "dee", "visitor"] {
                let cookie = c.cookies.get(who).map(String::as_str);
                let mut open = Vec::new();
                for path in ["staff/before", &format!("staff/around/{line}"), "staff/search?q=zebracrossing", "general/search?q=channel:staff%20zebracrossing", "general/search?q=zebracrossing"] {
                    let (status, _, body) = latest_of(&c.rig, &format!("/chat/{}/{path}", c.name), cookie).await;
                    open.push((path.to_owned(), status == 200 && body.to_string().contains("zebracrossing")));
                }
                wrong.extend(open.into_iter().filter(|(_, open)| *open != sees.contains(&who)).map(|(path, open)| format!("{when}, public {public}: {path} is open to {who}: {open}")));
            }
        };
        let nothing = || serde_json::json!({});
        let keep_to = |roles: serde_json::Value| c.act("PUT", "/channels/staff/roles", serde_json::json!({ "roles": roles }));
        check("kept to two roles", &["owner", "ann", "bob", "cy"]).await;
        c.ends("cy", "staff", false, c.act("DELETE", &format!("/roles/{}", c.others), nothing())).await;
        check("one of two is deleted", &["owner", "ann", "bob"]).await;

        let mut owners = c.open_all("owner", "staff").await;
        c.ends("ann", "staff", false, c.act("DELETE", &format!("/roles/{}", c.staffers), nothing())).await;
        check("the last is deleted", &["owner"]).await;
        c.say("staff", "owners still hear").await;
        for (kind, ws) in &mut owners {
            heard_until(ws, &format!("{kind:?} of an owner"), |f| f["text"] == "owners still hear").await;
        }

        keep_to(serde_json::json!([])).await;
        let all = ["owner", "ann", "bob", "cy", "dee", "visitor"];
        check("opened on purpose", if public { &all } else { &all[..5] }).await;
        let mut again = c.open_all("dee", "staff").await;
        c.say("staff", "open again").await;
        for (kind, ws) in &mut again {
            heard_until(ws, &format!("{kind:?} of a member"), |f| f["text"] == "open again").await;
        }

        for holder in ["bob", "dee"] {
            let id: Uuid = sqlx::query_scalar("INSERT INTO roles (group_name, name, color) VALUES ($1, 'fresh', '#ffffff') RETURNING id").bind(&c.name).fetch_one(&c.rig.pool).await.unwrap();
            c.act("POST", &format!("/roles/{id}/members"), serde_json::json!({ "name": c.names[holder] })).await;
            keep_to(serde_json::json!([id])).await;
            check("a new role", &["owner", holder]).await;
            c.act("DELETE", &format!("/roles/{id}"), nothing()).await;
            check("and gone again", &["owner"]).await;
        }
        sqlx::query("DELETE FROM chat_lines WHERE channel = $1").bind(&key).execute(&c.rig.pool).await.unwrap();
        c.done().await;
        assert!(wrong.is_empty(), "{}", wrong.join("\n"));
    }

    #[tokio::test]
    #[ignore]
    async fn a_public_channel_that_lost_its_roles_is_read_by_its_owners() {
        a_channel_that_lost_its_roles(true).await;
    }

    #[tokio::test]
    #[ignore]
    async fn a_private_channel_that_lost_its_roles_is_read_by_its_owners() {
        a_channel_that_lost_its_roles(false).await;
    }

    #[tokio::test]
    #[ignore]
    async fn open_sockets_follow_a_channel_and_a_group_deleted() {
        let c = club("gone").await;
        c.ends("ann", "lounge", false, c.act("DELETE", "/channels/lounge", serde_json::json!({}))).await;
        c.ends("ann", "staff", true, c.act("DELETE", "", serde_json::json!({}))).await;
        c.done().await;
    }

    #[tokio::test]
    #[ignore]
    async fn a_person_who_keeps_access_misses_nothing_while_others_lose_it() {
        let c = club("keeps").await;
        let mut kept = c.open_all("bob", "staff").await;
        let mut admin = c.open_all("owner", "staff").await;
        let mut said = Vec::new();
        for n in 0..60 {
            match n {
                10 => c.act("DELETE", &format!("/roles/{}/members/{}", c.staffers, c.names["ann"]), serde_json::json!({})).await,
                20 => c.act("POST", "/kick", serde_json::json!({ "name": c.names["ann"] })).await,
                30 => c.act("PUT", "/channels/staff/roles", serde_json::json!({ "roles": [c.staffers] })).await,
                40 => c.act("DELETE", &format!("/roles/{}", c.others), serde_json::json!({})).await,
                50 => c.act("DELETE", "/channels/lounge", serde_json::json!({})).await,
                _ => {}
            }
            let text = format!("line {n}");
            c.say("staff", &text).await;
            said.push(text);
            tokio::time::sleep(Duration::from_millis(15)).await;
        }
        for (kind, ws) in kept.iter_mut().chain(admin.iter_mut()) {
            let frames = heard(ws, Duration::from_millis(700)).await;
            assert_eq!(texts(&frames), said, "{kind:?}: every line, once, in order");
            assert!(frames.iter().all(|f| f["type"] != "error"), "{kind:?}");
            assert!(frames.iter().filter(|f| f["type"] == "ready" || f["type"] == "subbed").count() <= 2, "{kind:?}: no second answer to its set");
        }
        c.done().await;
    }

    #[tokio::test]
    #[ignore]
    async fn lines_still_queued_when_access_ends_are_not_sent() {
        const SAID: usize = 900;
        let c = club("queued").await;
        let mut open = vec![(Kind::Every, c.open(Kind::Every, "ann", "staff").await), (Kind::RtEvery, c.open(Kind::RtEvery, "ann", "staff").await)];
        tokio::time::sleep(Duration::from_millis(500)).await;
        let pad = "x".repeat(20_000);
        for n in 0..SAID {
            c.say("staff", &format!("{n} {pad}")).await;
        }
        c.act("POST", "/kick", serde_json::json!({ "name": c.names["ann"] })).await;
        tokio::time::sleep(Duration::from_secs(1)).await;
        for (kind, ws) in &mut open {
            let frames = heard(ws, Duration::from_secs(3)).await;
            let got = texts(&frames).len();
            println!("{kind:?}: {got} of {SAID} had left before the cut");
            assert!(got > 0 && got < SAID, "{kind:?}: {got} lines");
            assert!(frames.iter().all(|f| f["type"] != "behind"), "{kind:?}");
        }
        c.done().await;
    }

    #[derive(Clone, Copy, Debug, PartialEq, Eq)]
    enum Door {
        Chat,
        ChatEvery,
        Rt,
        RtTicket,
        Events,
    }

    const DOORS: [Door; 5] = [Door::Chat, Door::ChatEvery, Door::Rt, Door::RtTicket, Door::Events];

    struct Home {
        club: Club,
        other: Rig,
        events: SocketAddr,
        _stop: watch::Sender<bool>,
    }

    async fn home(tag: &str) -> Home {
        let club = club(tag).await;
        sqlx::query("UPDATE users SET password_hash = $2 WHERE name = $1").bind(&club.names["ann"]).bind(crate::auth::NO_PASSWORD).execute(&club.rig.pool).await.unwrap();
        let other = rig().await;
        let (state, stop) = test_state().await;
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let events = listener.local_addr().unwrap();
        let app = crate::events::routes(state.gateway);
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        Home { club, other, events, _stop: stop }
    }

    impl Home {
        async fn login(&self, who: &str) -> String {
            let name = &self.club.names[who];
            let id: Uuid = sqlx::query_scalar("SELECT id FROM users WHERE name = $1").bind(name).fetch_one(&self.club.rig.pool).await.unwrap();
            cookie_of(&self.club.rig.pool, id, name).await
        }

        async fn ticket(&self, cookie: &str) -> String {
            let res = reqwest::Client::new().post(format!("http://{}/rt/ticket", self.club.rig.addr)).header("cookie", cookie).send().await.unwrap();
            res.json::<serde_json::Value>().await.unwrap()["ticket"].as_str().unwrap().to_owned()
        }

        async fn enter(&self, door: Door, cookie: &str) -> Client {
            use futures_util::SinkExt;
            use tokio_tungstenite::tungstenite::{client::IntoClientRequest, Message};
            let group = &self.club.name;
            let url = match door {
                Door::Chat => format!("ws://{}/chat/{group}/general", self.club.rig.addr),
                Door::ChatEvery => format!("ws://{}/chat/{group}/{EVERY_CHANNEL}", self.other.addr),
                Door::Rt => format!("ws://{}/rt", self.club.rig.addr),
                Door::RtTicket => format!("ws://{}/rt", self.other.addr),
                Door::Events => format!("ws://{}/events", self.events),
            };
            let mut ask = url.into_client_request().unwrap();
            if door != Door::RtTicket {
                ask.headers_mut().insert("cookie", cookie.parse().unwrap());
            }
            let (mut ws, _) = tokio_tungstenite::connect_async(ask).await.unwrap();
            ws.send(Message::text(r#"{"type":"hello"}"#)).await.unwrap();
            if door == Door::RtTicket {
                let ticket = self.ticket(cookie).await;
                ws.send(Message::text(serde_json::json!({ "type": "auth", "ticket": ticket }).to_string())).await.unwrap();
            }
            if matches!(door, Door::Rt | Door::RtTicket) {
                ws.send(Message::text(serde_json::json!({ "type": "sub", "rev": 1, "topics": [format!("chat:{group}/general")] }).to_string())).await.unwrap();
            }
            ws
        }

        async fn enter_all(&self, cookie: &str) -> Vec<(Door, Client)> {
            let mut open = Vec::new();
            for door in DOORS {
                open.push((door, self.enter(door, cookie).await));
            }
            tokio::time::sleep(Duration::from_millis(500)).await;
            open
        }

        async fn post(&self, cookie: &str, path: &str, body: serde_json::Value) {
            let res = reqwest::Client::new().post(format!("http://{}{path}", self.club.api)).header("cookie", cookie).json(&body).send().await.unwrap();
            assert_eq!(res.status().as_u16(), 204, "{path}");
        }

        async fn dm(&self, text: &str) {
            let ann = self.club.names["ann"].clone();
            crate::presence::publish(&mut self.club.rig.redis.clone(), &[("type", "dm".into()), ("name", ann), ("from", self.club.names["bob"].clone()), ("id", "7".into()), ("text", text.into()), ("at", "1".into())]).await;
        }

        async fn still_open(&self, open: &mut [(Door, Client)]) -> Vec<Door> {
            let mut left = Vec::new();
            for (door, ws) in open.iter_mut() {
                if closed(ws, Duration::from_secs(2)).await.is_none() {
                    left.push(*door);
                }
            }
            left
        }

        async fn all_hear(&self, open: &mut [(Door, Client)], text: &str) {
            self.club.say("general", text).await;
            self.dm(text).await;
            for (door, ws) in open.iter_mut() {
                let frames = heard(ws, Duration::from_millis(500)).await;
                let lines = frames.iter().filter(|f| f["type"] == "message" && f["text"] == text).count();
                let dms = frames.iter().filter(|f| f["type"] == "dm" && f["text"] == text).count();
                let want = match door {
                    Door::Chat | Door::ChatEvery => (1, 0),
                    Door::Rt | Door::RtTicket => (1, 1),
                    Door::Events => (0, 1),
                };
                assert_eq!((lines, dms), want, "{door:?}: {frames:?}");
            }
        }
    }

    async fn closed(ws: &mut Client, within: Duration) -> Option<u16> {
        use futures_util::StreamExt;
        use tokio_tungstenite::tungstenite::Message;
        let until = tokio::time::Instant::now() + within;
        loop {
            match tokio::time::timeout_at(until, ws.next()).await {
                Err(_) => return None,
                Ok(Some(Ok(Message::Close(frame)))) => return Some(frame.map_or(0, |f| f.code.into())),
                Ok(None | Some(Err(_))) => return Some(0),
                Ok(Some(Ok(_))) => {}
            }
        }
    }

    #[tokio::test]
    #[ignore]
    async fn open_connections_follow_the_login_they_came_from() {
        let h = home("cameby").await;
        let here = h.login("ann").await;
        let mut wrong = Vec::new();
        for (path, body) in [("/api/password", serde_json::json!({ "old": "", "new": "abcdefg1!" })), ("/api/logout", serde_json::json!({})), ("/api/logout-all", serde_json::json!({}))] {
            sqlx::query("UPDATE users SET password_hash = $2 WHERE name = $1").bind(&h.club.names["ann"]).bind(crate::auth::NO_PASSWORD).execute(&h.club.rig.pool).await.unwrap();
            let there = h.login("ann").await;
            let mut mine = h.enter_all(&here).await;
            let mut theirs = h.enter_all(&there).await;
            h.all_hear(&mut mine, "before").await;
            h.all_hear(&mut theirs, "before again").await;
            h.post(if path == "/api/logout" { &there } else { &here }, path, body).await;
            let left = h.still_open(&mut theirs).await;
            if !left.is_empty() {
                wrong.push(format!("{path}: open after their login ended: {left:?}"));
            }
            if path == "/api/logout-all" {
                let left = h.still_open(&mut mine).await;
                if !left.is_empty() {
                    wrong.push(format!("{path}: its own, open after their login ended: {left:?}"));
                }
            } else {
                h.all_hear(&mut mine, "after").await;
            }
        }
        assert!(wrong.is_empty(), "{wrong:#?}");
        h.club.done().await;
    }

    async fn next_frame(ws: &mut Client, kind: &str) -> serde_json::Value {
        use futures_util::StreamExt;
        let until = tokio::time::Instant::now() + Duration::from_secs(3);
        loop {
            let frame = tokio::time::timeout_at(until, ws.next()).await.unwrap_or_else(|_| panic!("no {kind} frame")).unwrap().unwrap();
            if let tokio_tungstenite::tungstenite::Message::Text(text) = frame {
                let frame: serde_json::Value = serde_json::from_str(&text).unwrap();
                if frame["type"] == kind {
                    return frame;
                }
            }
        }
    }

    #[tokio::test]
    #[ignore]
    async fn a_connection_that_comes_back_without_its_login_is_nobody_and_stays_open() {
        let h = home("comeback").await;
        let there = h.login("ann").await;
        let ticket = h.ticket(&there).await;
        h.post(&there, "/api/logout-all", serde_json::json!({})).await;
        for door in [Door::Chat, Door::Rt, Door::RtTicket, Door::Events] {
            let mut ws = h.enter(door, &there).await;
            if door != Door::Chat {
                assert_eq!(next_frame(&mut ws, "me").await["name"], serde_json::Value::Null, "{door:?}");
            }
            assert_eq!(closed(&mut ws, Duration::from_millis(1500)).await, None, "{door:?}");
        }
        for (ticket, ok) in [(ticket, true), ("0".repeat(32), false)] {
            use futures_util::SinkExt;
            let mut ws = h.enter(Door::Rt, "x=1").await;
            next_frame(&mut ws, "subbed").await;
            ws.send(tokio_tungstenite::tungstenite::Message::text(serde_json::json!({ "type": "auth", "ticket": ticket }).to_string())).await.unwrap();
            let authed = next_frame(&mut ws, "authed").await;
            assert_eq!((authed["ok"].as_bool(), authed.get("name")), (Some(ok), None));
        }
        h.club.done().await;
    }

    #[tokio::test]
    #[ignore]
    async fn a_ticket_from_the_version_before_asks_the_page_to_connect_again() {
        use futures_util::SinkExt;
        let h = home("oldticket").await;
        let ann: Uuid = sqlx::query_scalar("SELECT id FROM users WHERE name = $1").bind(&h.club.names["ann"]).fetch_one(&h.club.rig.pool).await.unwrap();
        let ticket = format!("{:032x}", rand::random::<u128>());
        let _: () = redis::cmd("SET").arg(format!("rtticket:{ticket}")).arg(ann.to_string()).arg("EX").arg(30).query_async(&mut h.club.rig.redis.clone()).await.unwrap();
        let mut ws = h.enter(Door::Rt, "x=1").await;
        ws.send(tokio_tungstenite::tungstenite::Message::text(serde_json::json!({ "type": "auth", "ticket": ticket }).to_string())).await.unwrap();
        assert_eq!(next_frame(&mut ws, "authed").await["ok"], false);
        h.club.done().await;
    }

    fn account_who(name: &str, id: Uuid) -> Who {
        Who { from: name.to_owned(), groups: Vec::new(), user_id: id }
    }

    #[tokio::test]
    #[ignore]
    async fn a_line_is_stored_in_the_channel_it_was_written_for() {
        use crate::auth::tests::{row, test_db, Change, Gap};
        let gap = Gap::default();
        let (s, _stop) = state_counted_by(&gap).await;
        let db = test_db().await;
        let group = format!("lsc{}", std::process::id());
        let user = row(&db, &group, Some("h")).await;
        sqlx::query("INSERT INTO groups (name, badge, color) VALUES ($1, 'LSC', '#5865f2')").bind(&group).execute(&db).await.unwrap();
        sqlx::query("INSERT INTO memberships (name, group_name, user_id) VALUES ($1, $1, $2)").bind(&group).bind(user).execute(&db).await.unwrap();
        let w = account_who(&group, user);
        let mut wrong = Vec::new();
        for how in ["renamed", "taken"] {
            for query in 1.. {
                let (old, new) = (format!("{group}/{how}-o{query}"), format!("{group}/{how}-n{query}"));
                crate::set_aside::tests::open_room(&db, &old).await;
                let uid: Uuid = sqlx::query_scalar("SELECT uid FROM channels WHERE server || '/' || name = $1").bind(&old).fetch_one(&db).await.unwrap();
                let change: Change = {
                    let (db, redis, old, new) = (db.clone(), s.redis.clone(), old.clone(), new.clone());
                    Arc::new(move || {
                        let (db, redis, old, new) = (db.clone(), redis.clone(), old.clone(), new.clone());
                        Box::pin(async move {
                            sqlx::query(&format!("UPDATE channels SET name = split_part($2, '/', 2), {} WHERE server || '/' || name = $1", crate::set_aside::RENAME_KEEPS_KEY)).bind(&old).bind(&new).execute(&db).await.unwrap();
                            crate::set_aside::move_stream(&redis, &old, &new).await.ok().unwrap();
                            if how == "taken" {
                                sqlx::query("INSERT INTO channels (server, name, lines_key) SELECT split_part($1, '/', 1), split_part($1, '/', 2), $1 || '~'").bind(&old).execute(&db).await.unwrap();
                            }
                        })
                    })
                };
                gap.before(query, change);
                let said = accept(&s, &old, &group, &w, "words", &[], (None, None), None, Some(uid), &Saved::default()).await;
                let unreached = gap.unreached();
                let lines = async |room: &str| s.redis.clone().xlen::<_, usize>(room_key(room)).await.unwrap();
                let (at_old, at_new) = (lines(&old).await, lines(&new).await);
                let stored = if unreached { (1, 0) } else { (0, 1) };
                if (at_old, at_new) != if said.is_ok() { stored } else { (0, 0) } {
                    wrong.push(format!("{how}, before query {query}: said {}, {at_old} lines under the old name, {at_new} under the new", said.is_ok()));
                }
                let _: i64 = s.redis.clone().del(&[room_key(&old), room_key(&new)]).await.unwrap();
                if unreached {
                    assert!(query > 1, "{query}");
                    break;
                }
            }
        }
        sqlx::query("DELETE FROM groups WHERE name = $1").bind(&group).execute(&db).await.unwrap();
        sqlx::query("DELETE FROM users WHERE id = $1").bind(user).execute(&db).await.unwrap();
        assert!(wrong.is_empty(), "{}", wrong.join("\n"));
    }

    #[tokio::test]
    #[ignore]
    async fn who_hears_of_a_line_is_looked_up_by_the_channel_it_is_in() {
        use crate::auth::tests::{row, test_db, Change, Gap};
        let gap = Gap::default();
        let (s, _stop) = state_counted_by(&gap).await;
        let mut r = s.redis.clone();
        let db = test_db().await;
        let group = format!("lwh{}", std::process::id());
        sqlx::query("INSERT INTO groups (name, badge, color) VALUES ($1, 'LWH', '#5865f2')").bind(&group).execute(&db).await.unwrap();
        let role: Uuid = sqlx::query_scalar("INSERT INTO roles (group_name, name, color) VALUES ($1, 'crew', '#ffffff') RETURNING id").bind(&group).fetch_one(&db).await.unwrap();
        let names = ["writer", "named", "member", "othernamed", "othermember"].map(|who| format!("{group}{who}"));
        let mut ids = Vec::new();
        for (n, name) in names.iter().enumerate() {
            let id = row(&db, name, Some("h")).await;
            sqlx::query("INSERT INTO memberships (name, group_name, user_id) VALUES ($1, $2, $3)").bind(name).bind(&group).bind(id).execute(&db).await.unwrap();
            if n < 3 {
                sqlx::query("INSERT INTO role_members (user_id, role_id) VALUES ($1, $2)").bind(id).bind(role).execute(&db).await.unwrap();
            }
            ids.push(id);
        }
        let w = account_who(&names[0], ids[0]);
        let words = format!("hi @{} and @{}", names[1], names[3]);
        let mut wrong = Vec::new();
        for (how, kept, meant) in [("taken", "role", true), ("taken", "role", false), ("taken", "hidden", false), ("renamed", "role", false)] {
            sqlx::query("UPDATE roles SET perms = $2 WHERE id = $1").bind(role).bind(if kept == "hidden" { crate::group_mod::CHANNELS } else { 0 }).execute(&db).await.unwrap();
            for query in 1.. {
                let case = format!("{how}-{kept}-{meant}");
                let (old, new) = (format!("{group}/{case}-o{query}"), format!("{group}/{case}-n{query}"));
                crate::set_aside::tests::open_room(&db, &old).await;
                let uid: Uuid = sqlx::query_scalar("UPDATE channels SET hidden = $2 WHERE server || '/' || name = $1 RETURNING uid").bind(&old).bind(kept == "hidden").fetch_one(&db).await.unwrap();
                if kept == "role" {
                    sqlx::query("INSERT INTO channel_roles (server, channel, role_id) SELECT server, name, $2 FROM channels WHERE uid = $1").bind(uid).bind(role).execute(&db).await.unwrap();
                }
                let _: i64 = r.del(&[format!("rl:mention:{}:{}", ids[0], ids[1]), format!("rl:mention:{}:{}", ids[0], ids[3])]).await.unwrap();
                let last: StreamRangeReply = r.xrevrange_count(crate::presence::EVENTS_KEY, "+", "-", 1).await.unwrap();
                let since = last.ids.first().map_or_else(|| "0-0".to_owned(), |e| e.id.clone());
                let change: Change = {
                    let (db, redis, old, new) = (db.clone(), s.redis.clone(), old.clone(), new.clone());
                    Arc::new(move || {
                        let (db, redis, old, new) = (db.clone(), redis.clone(), old.clone(), new.clone());
                        Box::pin(async move {
                            let mut tx = db.begin().await.unwrap();
                            sqlx::query(&format!("UPDATE channels SET name = split_part($2, '/', 2), {} WHERE server || '/' || name = $1", crate::set_aside::RENAME_KEEPS_KEY)).bind(&old).bind(&new).execute(&mut *tx).await.unwrap();
                            crate::notify::rename_room(&mut tx, &old, &new, &[]).await.unwrap();
                            tx.commit().await.unwrap();
                            crate::set_aside::move_stream(&redis, &old, &new).await.ok().unwrap();
                            if how == "taken" {
                                sqlx::query("INSERT INTO channels (server, name, lines_key) SELECT split_part($1, '/', 1), split_part($1, '/', 2), $1 || '~'").bind(&old).execute(&db).await.unwrap();
                            }
                        })
                    })
                };
                gap.before(query, change);
                let said = accept(&s, &old, &group, &w, &words, &[], (None, None), None, meant.then_some(uid), &Saved::default()).await;
                let mut told: Vec<(String, String)> = Vec::new();
                let until = tokio::time::Instant::now() + NOTIFY_LIMIT * 2;
                while said.is_ok() && tokio::time::Instant::now() < until {
                    let news: StreamRangeReply = r.xrange(crate::presence::EVENTS_KEY, format!("({since}"), "+").await.unwrap();
                    told = news
                        .ids
                        .iter()
                        .filter(|e| e.get::<String>("type").as_deref() == Some("notify") && e.get::<String>("actor") == Some(ids[0].to_string()))
                        .flat_map(|e| {
                            let to: HashMap<String, i64> = serde_json::from_str(&e.get::<String>("to").unwrap()).unwrap();
                            to.into_keys().map(move |name| (name, e.get::<String>("kind").unwrap()))
                        })
                        .collect();
                    if told.iter().any(|(_, kind)| kind == "chat") {
                        break;
                    }
                    tokio::time::sleep(Duration::from_millis(20)).await;
                }
                told.sort();
                let unreached = gap.unreached();
                let at_old: usize = r.xlen(room_key(&old)).await.unwrap();
                let rows: Vec<(String, String, String)> = sqlx::query_as("SELECT u.name, n.kind, n.channel FROM notifications n JOIN users u ON u.id = n.user_id WHERE n.user_id = ANY($1) ORDER BY u.name, n.kind").bind(&ids).fetch_all(&db).await.unwrap();
                let in_other = at_old == 1 && !unreached;
                let now = if unreached || in_other { &old } else { &new };
                let mut right: Vec<(String, String)> = if in_other { vec![(names[1].clone(), "mention".into()), (names[2].clone(), "chat".into()), (names[3].clone(), "mention".into()), (names[4].clone(), "chat".into())] } else { vec![(names[1].clone(), "mention".into()), (names[2].clone(), "chat".into())] };
                right.sort();
                if said.is_err() {
                    right.clear();
                }
                let stored: Vec<(String, String)> = rows.iter().map(|(name, kind, _)| (name.clone(), kind.clone())).collect();
                if stored != right || told != right || rows.iter().any(|(_, _, room)| room != now) || said.is_err() && query > 1 && !meant {
                    wrong.push(format!("{case}, before query {query}: said {}, in the other channel {in_other}, rows {rows:?}, told {told:?}", said.is_ok()));
                }
                sqlx::query("DELETE FROM notifications WHERE user_id = ANY($1)").bind(&ids).execute(&db).await.unwrap();
                let _: i64 = r.del(&[room_key(&old), room_key(&new)]).await.unwrap();
                if unreached {
                    assert!(query > 8, "{query}");
                    break;
                }
            }
        }
        sqlx::query("DELETE FROM groups WHERE name = $1").bind(&group).execute(&db).await.unwrap();
        sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(&ids).execute(&db).await.unwrap();
        assert!(wrong.is_empty(), "{}", wrong.join("\n"));
    }

    #[tokio::test]
    #[ignore]
    async fn censor_mode_stars_the_word_and_sends_it_while_block_refuses_and_warns() {
        let (s, _stop) = test_state().await;
        let pool = s.db.clone();
        let run = std::process::id();
        let group = format!("cz{run}");
        let name = format!("cz{run}u");
        sqlx::query("DELETE FROM groups WHERE name = $1").bind(&group).execute(&pool).await.unwrap();
        sqlx::query("DELETE FROM users WHERE name = $1").bind(&name).execute(&pool).await.unwrap();
        let user = crate::auth::tests::row(&pool, &name, Some("h")).await;
        sqlx::query("INSERT INTO groups (name, badge, color) VALUES ($1, 'CZ', '#5865f2')").bind(&group).execute(&pool).await.unwrap();
        sqlx::query("INSERT INTO channels (server, name) VALUES ($1, 'talk')").bind(&group).execute(&pool).await.unwrap();
        sqlx::query("INSERT INTO memberships (name, group_name, user_id) VALUES ($1, $2, $3)").bind(&name).bind(&group).bind(user).execute(&pool).await.unwrap();
        sqlx::query("INSERT INTO group_automod (group_name, enabled, version) VALUES ($1, true, 1)").bind(&group).execute(&pool).await.unwrap();
        sqlx::query("INSERT INTO group_banned_words (group_name, word, normalized) VALUES ($1, 'nigger', 'nigger'), ($1, 'ass', 'ass')")
            .bind(&group)
            .execute(&pool)
            .await
            .unwrap();
        let room = format!("{group}/talk");
        let mut r = s.redis.clone();
        let _: () = r.del(room_key(&room)).await.unwrap();
        let w = account_who(&name, user);
        let last_text = |r: &mut Redis| {
            let mut r = r.clone();
            let key = room_key(&room);
            async move {
                let reply: StreamRangeReply = r.xrevrange_count(key, "+", "-", 1).await.unwrap();
                reply.ids[0].get::<String>("text").unwrap()
            }
        };
        let warns = || sqlx::query_scalar::<_, i64>("SELECT count(*) FROM group_automod_warns WHERE group_name = $1 AND user_id = $2").bind(&group).bind(user);

        let said = accept(&s, &room, &group, &w, "hello N1GG3R and my ass", &[], (None, None), None, None, &Saved::default()).await.ok().unwrap();
        assert!(said.id.is_some());
        assert_eq!(said.censored.as_deref(), Some("hello N*GG*R and my *ss"));
        assert_eq!(last_text(&mut r).await, "hello N*GG*R and my *ss");
        let clean = accept(&s, &room, &group, &w, "hello there", &[], (None, None), None, None, &Saved::default()).await.ok().unwrap();
        assert_eq!(clean.censored, None);
        assert_eq!(last_text(&mut r).await, "hello there");
        assert_eq!(warns().fetch_one(&pool).await.unwrap(), 0, "censor mode never warns");

        sqlx::query("UPDATE group_automod SET mode = 'block', version = 2 WHERE group_name = $1").bind(&group).execute(&pool).await.unwrap();
        match accept(&s, &room, &group, &w, "hello nigger", &[], (None, None), None, None, &Saved::default()).await {
            Err(Refused::Words(words)) => assert_eq!(words, "that word isn't allowed here (warn 1/3)"),
            _ => panic!("block mode refuses"),
        }
        assert_eq!(last_text(&mut r).await, "hello there", "nothing was sent");
        assert_eq!(warns().fetch_one(&pool).await.unwrap(), 1);

        let _: () = r.del(room_key(&room)).await.unwrap();
        sqlx::query("DELETE FROM groups WHERE name = $1").bind(&group).execute(&pool).await.unwrap();
        sqlx::query("DELETE FROM users WHERE id = $1").bind(user).execute(&pool).await.unwrap();
        crate::automod::forget(&group);
    }

    async fn talker(pool: &PgPool, server: &str, tag: &str) -> (Uuid, String) {
        let name = format!("{tag}{}{}", std::process::id(), rand::random::<u32>());
        let id = crate::auth::tests::row(pool, &name, Some("h")).await;
        sqlx::query("INSERT INTO memberships (name, group_name, user_id) VALUES ($1, $2, $3)").bind(&name).bind(server).bind(id).execute(pool).await.unwrap();
        (id, cookie_of(pool, id, &name).await)
    }

    async fn talk_room(pool: &PgPool, tag: &str) -> (String, String) {
        let server = format!("{tag}{}{}", std::process::id(), rand::random::<u16>());
        sqlx::query("INSERT INTO groups (name, badge, color) VALUES ($1, 'SK', '#5865f2')").bind(&server).execute(pool).await.unwrap();
        sqlx::query("INSERT INTO channels (server, name) VALUES ($1, 'talk')").bind(&server).execute(pool).await.unwrap();
        (format!("{server}/talk"), server)
    }

    struct Desk {
        rig: Rig,
        api: String,
        server: String,
        cookie: String,
        user: Uuid,
    }

    impl Desk {
        async fn open(tag: &str) -> Desk {
            Desk::with(tag, true).await
        }

        async fn with(tag: &str, persist: bool) -> Desk {
            Desk::on(rig_of(persist).await, tag).await
        }

        async fn wide(tag: &str) -> Desk {
            crate::auth::tests::test_db().await.close().await;
            Desk::on(rig_on(as_deployed().await, true).await, tag).await
        }

        async fn on(rig: Rig, tag: &str) -> Desk {
            let state = crate::test_state(rig.pool.clone(), crate::shield::Config::from_vars(|_| None)).await;
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            let api = format!("http://{}/api/groups", listener.local_addr().unwrap());
            tokio::spawn(async move { axum::serve(listener, crate::router(state)).await.unwrap() });
            let server = format!("{tag}{}{}", std::process::id(), rand::random::<u16>());
            sqlx::query("INSERT INTO groups (name, badge, color) VALUES ($1, 'DK', '#5865f2')").bind(&server).execute(&rig.pool).await.unwrap();
            sqlx::query("INSERT INTO channels (server, name, home) VALUES ($1, 'general', true)").bind(&server).execute(&rig.pool).await.unwrap();
            let (user, cookie) = talker(&rig.pool, &server, tag).await;
            sqlx::query("UPDATE memberships SET owner = true WHERE user_id = $1").bind(user).execute(&rig.pool).await.unwrap();
            Desk { rig, api, server, cookie, user }
        }

        fn room(&self, channel: &str) -> String {
            format!("{}/{channel}", self.server)
        }

        async fn ask(&self, method: reqwest::Method, path: &str, body: serde_json::Value) -> u16 {
            let ask = reqwest::Client::new().request(method, format!("{}/{}/{path}", self.api, self.server)).header("cookie", &self.cookie);
            ask.json(&body).send().await.unwrap().status().as_u16()
        }

        async fn add(&self, channel: &str, kind: &str) -> u16 {
            self.ask(reqwest::Method::POST, "channels", serde_json::json!({ "name": channel, "kind": kind })).await
        }

        async fn rename(&self, from: &str, to: &str) -> u16 {
            self.ask(reqwest::Method::PUT, &format!("channels/{from}"), serde_json::json!({ "name": to })).await
        }

        async fn remove(&self, channel: &str) -> u16 {
            self.ask(reqwest::Method::DELETE, &format!("channels/{channel}"), serde_json::json!({})).await
        }

        async fn say(&self, channel: &str, text: &str) -> String {
            let said = rt_ask(&self.rig, &self.room(channel), &self.cookie, a_line(text)).await;
            assert_eq!(said["type"], "ack", "{said}");
            let id = said["id"].as_str().unwrap().to_owned();
            for _ in 0..40 {
                if self.rows(&id).await.len() == 1 {
                    break;
                }
                tokio::time::sleep(Duration::from_millis(50)).await;
            }
            reactions::set_line(&self.rig.pool, &self.key(channel).await, &id, self.user, "🔥", true).await.unwrap();
            id
        }

        async fn until_saved(&self, id: &str) {
            let until = tokio::time::Instant::now() + PATIENCE;
            while self.rows(id).await.is_empty() {
                assert!(tokio::time::Instant::now() < until, "{id} is not saved");
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
        }

        async fn rows(&self, id: &str) -> Vec<String> {
            self.kept_in("chat_lines l", "l.id", id).await
        }

        async fn kept_in(&self, table: &str, id_column: &str, id: &str) -> Vec<String> {
            let sql = format!(
                "SELECT COALESCE(c.server || '/' || c.name, l.channel) FROM {table} LEFT JOIN channels c ON {} = l.channel WHERE {id_column} = $1 AND starts_with(l.channel, $2)",
                crate::set_aside::key_sql!("c")
            );
            sqlx::query_scalar(&sql).bind(id).bind(format!("{}/", self.server)).fetch_all(&self.rig.pool).await.unwrap()
        }

        async fn key(&self, channel: &str) -> String {
            crate::set_aside::key_of(&self.rig.pool, &self.room(channel)).await.unwrap().unwrap()
        }

        async fn add_from_before(&self, channel: &str) {
            assert_eq!(self.add(channel, "text").await, 201);
            sqlx::query("UPDATE channels SET lines_key = NULL WHERE server = $1 AND name = $2").bind(&self.server).bind(channel).execute(&self.rig.pool).await.unwrap();
        }

        async fn reads(&self, channel: &str) -> [Vec<String>; 4] {
            let get = |path: String| latest_of(&self.rig, Box::leak(path.into_boxed_str()), Some(&self.cookie));
            let room = self.room(channel);
            let (_, _, latest) = get(format!("/chat/{room}/before")).await;
            let (_, _, before) = get(format!("/chat/{room}/before?id=9999999999999-0")).await;
            let (_, _, found) = get(format!("/chat/{room}/search?q=words%20channel:{channel}")).await;
            let messages: serde_json::Value =
                reqwest::Client::new().get(format!("{}/{}/messages", self.api, self.server)).header("cookie", &self.cookie).send().await.unwrap().json().await.unwrap();
            let messages = serde_json::json!({ "lines": messages[channel] });
            [ids_of(&latest), ids_of(&before), ids_of(&found), ids_of(&messages)]
        }

        async fn close(self) {
            self.close_with(&[]).await;
        }

        async fn close_with(self, users: &[Uuid]) {
            let users = [users, &[self.user]].concat();
            sqlx::query("DELETE FROM groups WHERE name = $1").bind(&self.server).execute(&self.rig.pool).await.unwrap();
            sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(users).execute(&self.rig.pool).await.unwrap();
        }
    }

    fn all(id: &str) -> [Vec<String>; 4] {
        std::array::from_fn(|_| vec![id.to_owned()])
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn a_reply_to_a_deleted_line_keeps_none_of_its_words() {
        use serde_json::{json, Value};

        const WORDS: &str = "marmalade";
        let desk = Desk::open("rdl").await;
        let general = desk.room("general");
        let name: String = sqlx::query_scalar("SELECT name FROM users WHERE id = $1").bind(desk.user).fetch_one(&desk.rig.pool).await.unwrap();
        let shot = desk.picture().await.to_string();
        let tell = async |line: Value| loop {
            let said = rt_ask(&desk.rig, &general, &desk.cookie, line.clone()).await;
            if said["error"] != SLOW_DOWN {
                break said;
            }
            tokio::time::sleep(Duration::from_millis(said["wait"].as_u64().unwrap())).await;
        };
        let answer_to = async |id: &str, text: &str| {
            let said = tell(json!({ "type": "say", "text": text, "reply": id })).await;
            assert_eq!(said["type"], "ack", "{said}");
            let id = said["id"].as_str().unwrap().to_owned();
            desk.until_saved(&id).await;
            id
        };
        let said = tell(json!({ "type": "say", "text": WORDS, "images": [shot] })).await;
        let doomed = said["id"].as_str().unwrap().to_owned();
        let stays = desk.say("general", "pumpkin").await;
        let answer = answer_to(&doomed, "found an answer").await;
        let second = answer_to(&doomed, "found a second answer").await;
        let other = answer_to(&stays, "found another").await;
        let last = tell(json!({ "type": "say", "text": "found the last" })).await["id"].as_str().unwrap().to_owned();
        desk.until_saved(&last).await;
        assert_eq!(desk.ask(reqwest::Method::POST, &format!("channels/general/pins/{answer}"), json!({})).await, 200);

        let get = async |url: String, cookie: Option<&str>| -> String {
            let ask = reqwest::Client::new().get(url);
            let ask = if let Some(cookie) = cookie { ask.header("cookie", cookie) } else { ask };
            ask.send().await.unwrap().text().await.unwrap()
        };
        let reads = async || {
            let (chat, group) = (format!("http://{}/chat/{general}", desk.rig.addr), format!("{}/{}", desk.api, desk.server));
            let mut all: Vec<(String, String)> = Vec::new();
            for cookie in [None, Some(desk.cookie.as_str())] {
                for path in ["before".to_owned(), format!("before?id={last}"), format!("around/{answer}"), "search?q=found".to_owned()] {
                    all.push((format!("{path} {}", cookie.is_some()), get(format!("{chat}/{path}"), cookie).await));
                }
                for path in ["messages".to_owned(), format!("messages?channel=general&before={last}"), "channels/general/pins".to_owned()] {
                    all.push((format!("{path} {}", cookie.is_some()), get(format!("{group}/{path}"), cookie).await));
                }
            }
            all.push(("a member's messages".into(), get(format!("{group}/members/{name}/messages"), Some(&desk.cookie)).await));
            let mut ws = socket(&desk.rig, &general, json!({ "type": "hello", "since": stays })).await;
            let filled = heard_until(&mut ws, "the lines since", |f| f["id"] == last.as_str()).await;
            all.push(("a socket's since".into(), json!({ "lines": filled }).to_string()));
            all
        };
        let quote_in = |body: &str, id: &str| -> Option<Value> {
            let body: Value = serde_json::from_str(body).unwrap();
            let lines = ["lines", "general", "pins"].iter().find_map(|key| body[key].as_array()).unwrap_or_else(|| panic!("{body}"));
            lines.iter().find(|line| line["id"] == id).map(|line| line["reply"].clone())
        };

        let before = reads().await;
        for (read, body) in &before {
            assert_eq!(quote_in(body, &answer).unwrap()["text"], WORDS, "{read}");
            assert_eq!(quote_in(body, &answer).unwrap()["images"], 1, "{read}");
        }
        let mut open = rt_open(&desk.rig, &general, &desk.cookie).await;
        heard_until(&mut open, "the topic", |f| f["type"] == "subbed").await;
        assert_eq!(desk.ask(reqwest::Method::DELETE, &format!("channels/general/messages/{doomed}"), json!({})).await, 204);
        heard_until(&mut open, "the delete", |f| f["type"] == "delete" && f["id"] == doomed.as_str()).await;

        let gone = json!({ "id": doomed, "gone": true });
        let clean = async |stage: &str| {
            for ((read, body), (_, was)) in reads().await.iter().zip(&before) {
                assert_eq!(quote_in(body, &answer), Some(gone.clone()), "{stage}: {read}");
                assert!(!body.contains(WORDS), "{stage}: {read}: {body}");
                assert_eq!(quote_in(body, &second), quote_in(was, &second).map(|_| gone.clone()), "{stage}: {read}: every reply to it");
                assert_eq!(quote_in(body, &other), quote_in(was, &other), "{stage}: {read}: a quote of a line that is there");
            }
        };
        clean("while redis has the lines").await;

        assert_eq!(tell(json!({ "type": "say", "text": "too late", "reply": doomed })).await["error"], NO_SUCH_LINE);
        let late = json!({ "id": doomed, "from": name, "text": WORDS, "verified": true, "images": 1 }).to_string();
        let crossed = say_in(&desk.rig.redis, &general, &[("from", "someone"), ("text", "crossed it"), ("v", "0"), ("r", &late)]).await;
        let frames = heard_until(&mut open, "the reply that crossed the delete", |f| f["id"] == crossed.as_str()).await;
        assert_eq!(frames.last().unwrap()["reply"], gone);
        let rooms = rooms_of(&desk.rig.pool, &desk.server).await;
        crate::saved_lines::copy_rooms(&desk.rig.pool, &desk.rig.redis, &rooms, &mut Default::default()).await.ok().unwrap();
        let (state, _stop) = state_on(desk.rig.pool.clone()).await;
        let slow = "9999999999000-0";
        remember(&state, (&general, desk.uid("general").await), slow, &account_who(&name, desk.user), "saved late", &[], (None, None), serde_json::from_str(&late).unwrap(), Vec::new());
        desk.until_saved(slow).await;

        let _: () = desk.rig.redis.clone().del(&[room_key(&general), gone_key(&general)]).await.unwrap();
        let kept: Vec<(String, Option<Value>)> = sqlx::query_as("SELECT id, reply FROM chat_lines WHERE channel = $1 AND reply IS NOT NULL ORDER BY at").bind(desk.key("general").await).fetch_all(&desk.rig.pool).await.unwrap();
        let quotes: Vec<(&str, &Value)> = kept.iter().map(|(id, reply)| (id.as_str(), reply.as_ref().unwrap())).collect();
        assert_eq!(quotes.iter().filter(|(_, reply)| **reply == gone).map(|(id, _)| *id).collect::<Vec<_>>(), [answer.as_str(), &second, &crossed, slow]);
        assert_eq!(quotes.iter().find(|(id, _)| *id == other).unwrap().1["text"], "pumpkin");
        let page = get(format!("http://{}/chat/{general}/before", desk.rig.addr), None).await;
        assert_eq!((quote_in(&page, &answer), page.contains(WORDS)), (Some(gone.clone()), false), "from the database alone");
        desk.close().await;
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn a_quote_stays_deleted_through_a_rename_and_no_longer_than_its_lines() {
        let desk = Desk::with("rdr", false).await;
        assert_eq!(desk.add("plans", "text").await, 201);
        let first = desk.line_there("plans", "marmalade", false).await;
        let quote = serde_json::json!({ "id": first, "from": "someone", "text": "marmalade", "verified": true, "images": 0 }).to_string();
        let answer = say_in(&desk.rig.redis, &desk.room("plans"), &[("from", "someone"), ("text", "yes"), ("v", "0"), ("r", &quote)]).await;
        let mut r = desk.rig.redis.clone();
        remove_line(held_by_name(&desk.rig.pool, &desk.room("plans")).await, &mut r, &first, &[]).await.unwrap();
        let shown = async |channel: &str| latest_of(&desk.rig, &format!("/chat/{}/before", desk.room(channel)), None).await.2["lines"][0]["reply"].clone();
        let gone = serde_json::json!({ "id": first, "gone": true });
        assert_eq!(shown("plans").await, gone);
        assert_eq!(desk.rename("plans", "ideas").await, 200);
        assert_eq!(shown("ideas").await, gone);

        let ideas = desk.room("ideas");
        let _: i64 = r.xdel(room_key(&ideas), &[&answer]).await.unwrap();
        let _: f64 = r.zincr(gone_key(&ideas), &first, -1000.0 * 2.0 * DELETED_SECS as f64).await.unwrap();
        let next = desk.line_there("ideas", "next", false).await;
        remove_line(held_by_name(&desk.rig.pool, &ideas).await, &mut r, &next, &[]).await.unwrap();
        let known: Vec<String> = r.zrange(gone_key(&ideas), 0, -1).await.unwrap();
        assert_eq!(known, [next], "no line that is left can quote the first one");
        desk.close().await;
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn a_new_channel_starts_empty_whatever_its_name_was_used_for() {
        let desk = Desk::open("nce").await;
        assert_eq!(desk.add("plans", "text").await, 201);
        let first = desk.say("plans", "first words").await;
        assert_eq!(desk.reads("plans").await, all(&first));
        assert_eq!(desk.remove("plans").await, 204);
        assert_eq!(desk.add("plans", "text").await, 201);
        assert_eq!(desk.reads("plans").await, <[Vec<String>; 4]>::default());
        let second = desk.say("plans", "second words").await;
        assert_eq!(desk.reads("plans").await, all(&second));
        let kept = desk.rows(&first).await;
        assert!(kept.len() == 1 && kept[0].starts_with(&format!("{}~", desk.room("plans"))), "{kept:?}");
        let reacted: i64 = sqlx::query_scalar("SELECT count(*) FROM chat_reactions WHERE channel = $1").bind(&kept[0]).fetch_one(&desk.rig.pool).await.unwrap();
        assert_eq!(reacted, 1, "the reactions go with the line");
        let (_, path) = kept[0].split_once('/').unwrap();
        assert_eq!(latest_of(&desk.rig, &format!("/chat/{}/{path}/before", desk.server), Some(&desk.cookie)).await.0, 400);
        let mut r = desk.rig.redis.clone();
        let keys: Vec<String> = redis::cmd("KEYS").arg(format!("aside:chat:{}~*", desk.room("plans"))).query_async(&mut r).await.unwrap();
        assert_eq!(keys.len(), 1);
        let ttl: i64 = r.ttl(&keys[0]).await.unwrap();
        assert!(ttl > 0 && ttl <= ROOM_TTL_SECS, "{ttl}");
        desk.close().await;
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn a_renamed_channel_brings_its_own_lines_and_no_others() {
        let desk = Desk::open("rno").await;
        for channel in ["old", "mine"] {
            assert_eq!(desk.add(channel, "text").await, 201);
        }
        let old = desk.say("old", "old words").await;
        let mine = desk.say("mine", "my words").await;
        assert_eq!(desk.remove("old").await, 204);
        let left = history::store(&desk.rig.pool, &desk.room("old"), &mine, ("someone", None), "left words", None, (None, None), false, &[], None, &[]).await;
        left.unwrap();
        assert_eq!(desk.rename("mine", "old").await, 200, "a line under the name with the same id is no collision");
        assert_eq!(desk.reads("old").await, all(&mine));
        assert_eq!(desk.kept_in("chat_reactions l", "l.line_id", &mine).await, [desk.room("old")]);
        assert_eq!(desk.rows(&old).await.len(), 1);
        assert_eq!(desk.rename("old", "mine").await, 200);
        assert_eq!(desk.reads("mine").await, all(&mine));
        assert_eq!(desk.add("old", "text").await, 201);
        assert_eq!(desk.reads("old").await, <[Vec<String>; 4]>::default());
        assert_eq!(desk.rename("general", "lobby").await, 200);
        assert_eq!(desk.add("general", "voice").await, 201);
        desk.close().await;
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn names_change_hands_and_every_line_stays_with_its_channel() {
        for before in [true, false] {
            let desk = Desk::open("nch").await;
            for channel in ["cats", "dogs"] {
                if before {
                    desk.add_from_before(channel).await;
                } else {
                    assert_eq!(desk.add(channel, "text").await, 201);
                }
            }
            let cats = desk.say("cats", "cat words").await;
            let dogs = desk.say("dogs", "dog words").await;
            let keys = [desk.key("cats").await, desk.key("dogs").await];
            assert_eq!(keys[0] == desk.room("cats"), before);
            for (from, to) in [("cats", "spare"), ("dogs", "cats"), ("spare", "dogs")] {
                assert_eq!(desk.rename(from, to).await, 200, "{from} to {to}");
            }
            assert_eq!([desk.key("dogs").await, desk.key("cats").await], keys, "the lines are not moved, before {before}");
            for (channel, id) in [("dogs", &cats), ("cats", &dogs)] {
                assert_eq!(desk.reads(channel).await, all(id), "before {before}: {channel}");
                let _: () = desk.rig.redis.clone().del(room_key(&desk.room(channel))).await.unwrap();
                assert_eq!(desk.reads(channel).await, all(id), "before {before}: {channel} from the saved lines alone");
                let room = desk.room(channel);
                let (_, _, latest) = latest_of(&desk.rig, &format!("/chat/{room}/before"), Some(&desk.cookie)).await;
                assert_eq!(latest["lines"][0]["reactions"][0]["emoji"], "🔥", "before {before}: {channel}");
            }
            let kept = history::by_account(&desk.rig.pool, &[desk.room("cats"), desk.room("dogs")], desk.user, None, 10).await.unwrap();
            let kept: Vec<(String, String)> = kept.into_iter().map(|(room, line)| (room, line.id)).collect();
            assert_eq!(kept, [(desk.room("cats"), dogs.clone()), (desk.room("dogs"), cats.clone())], "each with the name its channel has now");

            assert_eq!(desk.remove("cats").await, 204);
            assert_eq!(desk.add("cats", "text").await, 201);
            assert_eq!(desk.reads("cats").await, <[Vec<String>; 4]>::default(), "before {before}: a new channel has nothing of the deleted one");
            assert_eq!(desk.rows(&dogs).await, [keys[1].clone()], "the deleted channel's line is kept, in no channel");
            let again = desk.say("cats", "new words").await;
            assert_eq!(desk.reads("cats").await, all(&again));
            assert_eq!(desk.reads("dogs").await, all(&cats));
            desk.close().await;
        }
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn a_server_that_stops_in_the_middle_of_a_rename_loses_no_line() {
        for before in [true, false] {
            let desk = Desk::open("mid").await;
            if before {
                desk.add_from_before("cats").await;
            } else {
                assert_eq!(desk.add("cats", "text").await, 201);
            }
            let mut ids = vec![desk.say("cats", "first words").await, desk.say("cats", "more words").await];
            crate::set_aside::move_stream(&desk.rig.redis, &desk.room("cats"), &desk.room("dogs")).await.ok().unwrap();
            let same = |ids: &[String]| -> [Vec<String>; 4] {
                let newest_first = ids.iter().rev().cloned().collect();
                [ids.to_vec(), ids.to_vec(), newest_first, ids.to_vec()]
            };
            assert_eq!(desk.reads("cats").await, same(&ids), "before {before}: the stream moved and the name did not");
            ids.push(desk.say("cats", "words after the start").await);
            assert_eq!(desk.reads("cats").await, same(&ids), "before {before}: and it goes on");
            assert_eq!(desk.rename("cats", "dogs").await, 200, "the rename can be asked for again");
            assert_eq!(desk.reads("dogs").await, same(&ids), "before {before}: every line once, under the new name");
            let rooms = rooms_of(&desk.rig.pool, &desk.server).await;
            assert!(matches!(crate::saved_lines::copy_rooms(&desk.rig.pool, &desk.rig.redis, &rooms, &mut Default::default()).await, Ok(0)));
            desk.close().await;
        }
    }

    #[tokio::test]
    #[ignore]
    async fn a_name_whose_lines_belong_to_a_renamed_channel_is_not_given_out_without_a_new_key() {
        let desk = Desk::open("old").await;
        desk.add_from_before("cats").await;
        assert_eq!(desk.rename("cats", "dogs").await, 200);
        let as_before = sqlx::query("INSERT INTO channels (server, name) VALUES ($1, 'cats') ON CONFLICT DO NOTHING").bind(&desk.server).execute(&desk.rig.pool).await.unwrap();
        assert_eq!(as_before.rows_affected(), 0, "an older server says the name is taken");
        assert_eq!(desk.add("cats", "text").await, 201);
        assert_ne!(desk.key("cats").await, desk.key("dogs").await);
        desk.close().await;
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn a_channel_with_many_lines_is_renamed_and_deleted_as_fast_as_an_empty_one() {
        let desk = Desk::wide("big").await;
        desk.add_from_before("busy").await;
        let fill = "INSERT INTO chat_lines (channel, id, at, seq, speaker, text, verified) SELECT $1, (1700000000000 + n) || '-0', to_timestamp(1700000000 + n / 1000.0), 0, 'someone', 'words', false FROM generate_series(1, 30000) n";
        sqlx::query(fill).bind(desk.room("busy")).execute(&desk.rig.pool).await.unwrap();
        let written = async || {
            let sql = "SELECT count(*) FROM chat_lines WHERE channel = $1 AND xmin = (SELECT xmin FROM chat_lines WHERE channel = $1 AND id = '1700000000001-0')";
            sqlx::query_scalar::<_, i64>(sql).bind(desk.room("busy")).fetch_one(&desk.rig.pool).await.unwrap()
        };
        assert_eq!(desk.rename("busy", "calm").await, 200);
        let id = desk.say("calm", "after the rename").await;
        assert_eq!(desk.rows(&id).await, [desk.room("calm")]);
        assert_eq!(written().await, 30_000, "a rename writes no saved line");
        assert_eq!(desk.remove("calm").await, 204);
        assert_eq!(written().await, 30_000, "nor does deleting it");
        sqlx::query("DELETE FROM chat_lines WHERE channel = $1").bind(desk.room("busy")).execute(&desk.rig.pool).await.unwrap();
        desk.close().await;
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn a_row_written_late_follows_its_channel() {
        let desk = Desk::open("rwl").await;
        assert_eq!(desk.add("plans", "text").await, 201);
        let pool = &desk.rig.pool;
        let plans = desk.room("plans");
        let uid: Uuid = sqlx::query_scalar("SELECT uid FROM channels WHERE server = $1 AND name = 'plans'").bind(&desk.server).fetch_one(pool).await.unwrap();
        let late = |id: &'static str| {
            let (pool, plans) = (pool.clone(), plans.clone());
            async move {
                let crate::set_aside::Begun { mut tx, key, .. } = crate::set_aside::begin_in(&pool, &plans, uid).await.unwrap();
                history::store(&mut *tx, &key, id, ("someone", None), "late words", None, (None, None), false, &[], None, &[]).await.unwrap();
                tx.commit().await.unwrap();
            }
        };
        let mut tx = desk.rig.pool.begin().await.unwrap();
        sqlx::query("UPDATE channels SET name = 'moved' WHERE uid = $1").bind(uid).execute(&mut *tx).await.unwrap();
        let waiting = tokio::spawn(late("1729000000001-0"));
        tokio::time::sleep(Duration::from_millis(200)).await;
        assert!(!waiting.is_finished(), "a row waits for a rename under way");
        tx.commit().await.unwrap();
        waiting.await.unwrap();
        assert_eq!(desk.rows("1729000000001-0").await, [desk.room("moved")]);
        assert_eq!(desk.remove("moved").await, 204);
        assert_eq!(desk.add("plans", "text").await, 201);
        late("1729000000002-0").await;
        assert_eq!(desk.rows("1729000000002-0").await, [crate::set_aside::aside(&plans, uid)]);
        assert_eq!(desk.reads("plans").await, <[Vec<String>; 4]>::default());
        desk.close().await;
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn a_deleted_line_stays_deleted() {
        use sqlx::Connection;
        let mut wrong = Vec::new();
        for by_author in [true, false] {
            let desk = Desk::wide("dls").await;
            assert_eq!(desk.add("plans", "text").await, 201);
            let (author, theirs) = talker(&desk.rig.pool, &desk.server, "dla").await;
            let cookie = if by_author { &theirs } else { &desk.cookie };
            let mut other = apart().await;
            let mut slow = other.begin().await.unwrap();
            let holder: i32 = sqlx::query_scalar("SELECT pg_backend_pid() FROM users WHERE id = $1 FOR UPDATE").bind(author).fetch_one(&mut *slow).await.unwrap();
            let said = rt_ask(&desk.rig, &desk.room("plans"), &theirs, a_line("words")).await;
            assert_eq!(said["type"], "ack", "{said}");
            let id = said["id"].as_str().unwrap();
            until_one_waits(&desk.rig.pool, holder).await;
            let delete = reqwest::Client::new().delete(format!("{}/{}/channels/plans/messages/{id}", desk.api, desk.server)).header("cookie", cookie).send();
            let let_go = async {
                soon().await;
                slow.rollback().await.unwrap();
            };
            let (deleted, ()) = tokio::join!(delete, let_go);
            assert_eq!(deleted.unwrap().status().as_u16(), 204);
            soon().await;
            let (rows, reads) = (desk.rows(id).await, desk.reads("plans").await);
            if !rows.is_empty() || reads != <[Vec<String>; 4]>::default() {
                wrong.push(format!("deleted by its author {by_author}: kept in {rows:?}, read as {reads:?}"));
            }
            desk.close_with(&[author]).await;
        }
        assert!(wrong.is_empty(), "{}", wrong.join("\n"));
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn a_line_is_not_saved_while_nobody_can_say_whether_it_was_deleted() {
        use crate::saved_lines::{copy_rooms, Copied};

        let desk = Desk::wide("dln").await;
        assert_eq!(desk.add("plans", "text").await, 201);
        let (room, uid) = (desk.room("plans"), desk.uid("plans").await);
        let (mut state, _stop) = state_on(desk.rig.pool.clone()).await;
        let mut admin = desk.rig.redis.clone();
        let blind = format!("blind{}", rand::random::<u32>());
        let _: () = redis::cmd("ACL").arg(&["SETUSER", &blind, "on", ">blind", "~*", "&*", "+@all", "-exists"]).query_async(&mut admin).await.unwrap();
        let mut url = reqwest::Url::parse(&std::env::var("REDIS_URL").unwrap_or_else(|_| "redis://127.0.0.1:6379/15".into())).unwrap();
        url.set_username(&blind).unwrap();
        url.set_password(Some("blind")).unwrap();
        state.redis = crate::connect_redis(url.as_str()).await;
        assert!(state.redis.exists::<_, bool>("any").await.is_err(), "this connection cannot ask");

        let who = Who { from: "someone".into(), groups: Vec::new(), user_id: desk.user };
        let words = [("from", "someone"), ("text", "words"), ("v", "1")];
        let gone = say_in(&desk.rig.redis, &room, &words).await;
        let stays = say_in(&desk.rig.redis, &room, &words).await;
        assert_eq!(desk.delete(format!("channels/plans/messages/{gone}")).await, 204);
        for id in [&gone, &stays] {
            remember(&state, (&room, uid), id, &who, "words", &[], (None, None), None, Vec::new());
        }
        real_pause(2500).await;
        let after_the_tries = [desk.rows(&gone).await, desk.rows(&stays).await];
        let rooms = rooms_of(&desk.rig.pool, &desk.server).await;
        let copied = copy_rooms(&desk.rig.pool, &desk.rig.redis, &rooms, &mut Copied::new()).await;
        let after_the_copy = [desk.rows(&gone).await, desk.rows(&stays).await];
        let _: () = redis::cmd("ACL").arg(&["DELUSER", &blind]).query_async(&mut admin).await.unwrap();
        desk.close().await;
        assert_eq!(after_the_tries, [Vec::<String>::new(), Vec::new()], "an unknown answer writes nothing, also on the last try");
        assert!(matches!(copied, Ok(1)));
        assert_eq!(after_the_copy, [Vec::new(), vec![room]], "the copy brings the line that still exists, and only that one");
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn a_deleted_line_stays_deleted_when_it_is_saved_late() {
        let desk = Desk::wide("dlt").await;
        assert_eq!(desk.add("plans", "text").await, 201);
        let (state, _stop) = state_on(desk.rig.pool.clone()).await;
        let uid: Uuid = sqlx::query_scalar("SELECT uid FROM channels WHERE server = $1 AND name = 'plans'").bind(&desk.server).fetch_one(&desk.rig.pool).await.unwrap();
        let who = Who { from: "someone".into(), groups: Vec::new(), user_id: desk.user };
        let late = |id: &str| remember(&state, (&desk.room("plans"), uid), id, &who, "words", &[], (None, None), None, Vec::new());
        let gone = say_in(&desk.rig.redis, &desk.room("plans"), &[("from", "someone"), ("text", "words"), ("v", "1")]).await;
        let stays = say_in(&desk.rig.redis, &desk.room("plans"), &[("from", "someone"), ("text", "words"), ("v", "1")]).await;
        assert_eq!(desk.delete(format!("channels/plans/messages/{gone}")).await, 204);
        late(&gone);
        soon().await;
        let in_place = desk.rows(&gone).await;
        assert_eq!(desk.rename("plans", "moved").await, 200);
        late(&gone);
        late(&stays);
        soon().await;
        let after_a_rename = desk.rows(&gone).await;
        let kept = desk.rows(&stays).await;
        let _: () = desk.rig.redis.clone().del(room_key(&desk.room("moved"))).await.unwrap();
        let trimmed = say_in(&desk.rig.redis, &desk.room("moved"), &[("from", "someone"), ("text", "words"), ("v", "1")]).await;
        let _: () = desk.rig.redis.clone().del(room_key(&desk.room("moved"))).await.unwrap();
        late(&trimmed);
        soon().await;
        let past_the_stream = desk.rows(&trimmed).await;
        let room = desk.room("moved");
        desk.close().await;
        assert_eq!((in_place, after_a_rename), (Vec::new(), Vec::new()));
        assert_eq!((kept, past_the_stream), (vec![room.clone()], vec![room]), "every other line is kept, also one the stream has let go of");
    }

    #[tokio::test]
    #[ignore]
    async fn a_socket_opened_while_the_login_could_not_be_read_is_known_once_it_can() {
        use futures_util::SinkExt;
        use tokio_tungstenite::tungstenite::{client::IntoClientRequest, Message as Sent};
        let db = crate::auth::tests::test_db().await;
        let one = crate::db_pool::options().max_connections(1).acquire_timeout(Duration::from_secs(2)).connect_lazy(&std::env::var("TEST_DATABASE_URL").unwrap()).unwrap();
        let rig = rig_on(one, false).await;
        let server = format!("rtl{}", std::process::id());
        sqlx::query("INSERT INTO groups (name, badge, color, public) VALUES ($1, 'RTL', '#5865f2', false)").bind(&server).execute(&db).await.unwrap();
        sqlx::query("INSERT INTO channels (server, name, home) VALUES ($1, 'general', true)").bind(&server).execute(&db).await.unwrap();
        let (user, cookie) = talker(&db, &server, "rtl").await;
        let name: String = sqlx::query_scalar("SELECT name FROM users WHERE id = $1").bind(user).fetch_one(&db).await.unwrap();
        let topic = format!("chat:{server}/general");
        let sub = |rev: u64| Sent::text(serde_json::json!({ "type": "sub", "rev": rev, "topics": [topic] }).to_string());

        let named = |f: &serde_json::Value| f["type"] == "me" && f["name"] == name.as_str();
        let answers = |f: &serde_json::Value, rev: u64| f["type"] == "subbed" && f["rev"] == rev;
        let busy = |f: &serde_json::Value| f["type"] == "subbed" && f["refused"][0]["error"] == "chat is busy, try again";

        let mut open = format!("ws://{}/rt", rig.addr).into_client_request().unwrap();
        open.headers_mut().insert("cookie", cookie.parse().unwrap());
        let known = in_the_end("the login reads", || crate::auth::whoami(&rig.pool, open.headers())).await;
        assert_eq!(known.map(|a| a.id), Some(user));
        let held = in_the_end("the one connection", || rig.pool.acquire()).await;
        let (mut ws, _) = tokio_tungstenite::connect_async(open).await.unwrap();
        ws.send(Sent::text(r#"{"type":"hello"}"#)).await.unwrap();
        ws.send(sub(1)).await.unwrap();
        let during = heard_and_after(&mut ws, "an answer without a login", |f| answers(f, 1), Duration::from_millis(1000)).await;
        drop(held);
        let mut after = heard_until(&mut ws, "the login is known", named).await;
        if !after.iter().any(|f| answers(f, 1)) {
            after.extend(heard_until(&mut ws, "the page is told to ask again", |f| answers(f, 1)).await);
        }
        let until = tokio::time::Instant::now() + PATIENCE;
        let mut rev = 1;
        let again = loop {
            rev += 1;
            ws.send(sub(rev)).await.unwrap();
            let frames = heard_and_after(&mut ws, "an answer", |f| answers(f, rev), Duration::from_millis(600)).await;
            if !frames.iter().any(busy) || tokio::time::Instant::now() >= until {
                break frames;
            }
        };
        sqlx::query("DELETE FROM groups WHERE name = $1").bind(&server).execute(&db).await.unwrap();
        sqlx::query("DELETE FROM users WHERE id = $1").bind(user).execute(&db).await.unwrap();

        assert!(during.iter().any(busy), "{during:?}");
        assert!(!during.iter().any(named), "{during:?}");
        assert!(again.iter().any(|f| f["type"] == "subbed" && f["topics"] == serde_json::json!([topic])), "{again:?}");
    }

    #[tokio::test]
    #[ignore]
    async fn the_live_link_says_whether_a_group_changed_since_its_page_was_read() {
        use futures_util::SinkExt;
        use serde_json::json;
        use tokio_tungstenite::tungstenite::{client::IntoClientRequest, Message as Sent};
        let rig = rig().await;
        let server = format!("tsa{}", std::process::id());
        sqlx::query("INSERT INTO groups (name, badge, color) VALUES ($1, 'TSA', '#5865f2')").bind(&server).execute(&rig.pool).await.unwrap();
        sqlx::query("INSERT INTO channels (server, name, home) VALUES ($1, 'general', true), ($1, 'staff', false)").bind(&server).execute(&rig.pool).await.unwrap();
        let role: Uuid = sqlx::query_scalar("INSERT INTO roles (group_name, name, color) VALUES ($1, 'staff', '#ffffff') RETURNING id").bind(&server).fetch_one(&rig.pool).await.unwrap();
        sqlx::query("INSERT INTO channel_roles (server, channel, role_id) VALUES ($1, 'staff', $2)").bind(&server).bind(role).execute(&rig.pool).await.unwrap();
        let (owner, own) = talker(&rig.pool, &server, "tso").await;
        sqlx::query("UPDATE memberships SET owner = true WHERE user_id = $1").bind(owner).execute(&rig.pool).await.unwrap();
        let (member, ann) = talker(&rig.pool, &server, "tsm").await;
        let name: String = sqlx::query_scalar("SELECT name FROM users WHERE id = $1").bind(member).fetch_one(&rig.pool).await.unwrap();
        let api = crate::router(crate::test_state(rig.pool.clone(), crate::shield::Config::from_vars(|_| None)).await);
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}/api/groups/{server}", listener.local_addr().unwrap());
        let up = tokio::spawn(async move { axum::serve(listener, api).await.unwrap() });
        let read = async |cookie: &str| -> serde_json::Value { reqwest::Client::new().get(&base).header("cookie", cookie).send().await.unwrap().json::<serde_json::Value>().await.unwrap()["told"].clone() };
        let topic = format!("group:{server}");
        let link = async |cookie: &str, since: &serde_json::Value| -> serde_json::Value {
            let mut open = format!("ws://{}/rt", rig.addr).into_client_request().unwrap();
            open.headers_mut().insert("cookie", cookie.parse().unwrap());
            let (mut ws, _) = tokio_tungstenite::connect_async(open).await.unwrap();
            for frame in [json!({ "type": "hello" }), json!({ "type": "sub", "rev": 1, "topics": [topic] }), json!({ "type": "sub", "rev": 2, "topics": [topic], "since": { &topic: since } })] {
                ws.send(Sent::text(frame.to_string())).await.unwrap();
            }
            let said = heard_until(&mut ws, "an answer to since", |f| f["type"] == "told").await.pop().unwrap();
            assert_eq!((&said["topic"], &said["id"]), (&json!(topic), since));
            json!([said["to"], said["all"]])
        };
        let seen = || vec![("type", "seen".to_owned()), ("name", "someone".to_owned()), ("here", "1".to_owned())];
        let renamed = |to: &str| vec![("type", "renamed".to_owned()), ("name", "someone".to_owned()), ("to", to.to_owned())];
        crate::presence::publish(&mut rig.redis.clone(), &seen()).await;
        let next = format!("tsn{}", std::process::id());
        sqlx::query("INSERT INTO groups (name, badge, color) VALUES ($1, 'TSN', '#5865f2')").bind(&next).execute(&rig.pool).await.unwrap();
        let elsewhere: serde_json::Value = reqwest::Client::new().get(base.replace(&server, &next)).header("cookie", &ann).send().await.unwrap().json().await.unwrap();

        let mut wrong = Vec::new();
        for (what, mark, after, whole) in [
            ("somebody elsewhere has a new name", None, vec![renamed("nobody-here")], true),
            ("much happened elsewhere", None, vec![seen(); 300], true),
            ("somebody here has a new name", None, vec![renamed(&name)], false),
            ("the mark of another group", Some(elsewhere["told"]["id"].clone()), vec![], false),
            ("the mark of somebody else", Some(read(&own).await["id"].clone()), vec![], false),
            ("the mark of nobody", Some(read("").await["id"].clone()), vec![], false),
            ("a mark of the older kind", Some(json!("1729000000000-0")), vec![], false),
            ("a broken mark", Some(json!("words, not a mark")), vec![], false),
        ] {
            let since = match mark {
                Some(mark) => mark,
                None => read(&ann).await["id"].clone(),
            };
            crate::presence::publish_together(&mut rig.redis.clone(), &after).await;
            let got = link(&ann, &since).await;
            if got != json!([name, whole]) {
                wrong.push(format!("{what}: {got}, not {whole}"));
            }
        }
        for (what, method, path, body, who, whole) in [
            ("nothing", "", String::new(), json!({}), &ann, true),
            ("nothing, signed out", "", String::new(), json!({}), &String::new(), true),
            ("a new name", "PUT", "/name".into(), json!({ "name": format!("{server}-new") }), &ann, false),
            ("new words, signed out", "PUT", "/about".into(), json!({ "about": "new words" }), &String::new(), false),
            ("a new channel", "POST", "/channels".into(), json!({ "name": "fresh" }), &ann, false),
            ("a role change", "PUT", format!("/roles/{role}"), json!({ "name": "crew", "color": "#000000" }), &ann, false),
            ("a role given", "POST", format!("/roles/{role}/members"), json!({ "name": name }), &ann, false),
            ("a role taken", "DELETE", format!("/roles/{role}/members/{name}"), json!({}), &ann, false),
            ("a channel only the staff see", "PUT", "/channels/staff".into(), json!({ "about": "hush" }), &ann, true),
            ("a channel the owner sees", "PUT", "/channels/staff".into(), json!({ "about": "hush hush" }), &own, false),
            ("the group turned private", "PUT", "/access".into(), json!({ "public": false }), &ann, false),
            ("private, signed out", "", String::new(), json!({}), &String::new(), false),
            ("a kick", "POST", "/kick".into(), json!({ "name": name }), &ann, false),
        ] {
            let told = read(who).await;
            let to = if who.is_empty() { json!(null) } else if who == &ann { json!(name) } else { told["to"].clone() };
            assert_eq!(told["to"], to, "{what}");
            if !method.is_empty() {
                let done = reqwest::Client::new().request(method.parse().unwrap(), format!("{base}{path}")).header("cookie", &own).json(&body).send().await.unwrap();
                assert!(done.status().is_success(), "{what}: {} {}", done.status(), done.text().await.unwrap());
            }
            let got = link(who, &told["id"]).await;
            if got != json!([to, whole]) {
                wrong.push(format!("{what}: {got}, not {whole}"));
            }
        }
        up.abort();
        sqlx::query("DELETE FROM groups WHERE name = $1 OR name = $2").bind(&server).bind(&next).execute(&rig.pool).await.unwrap();
        sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(vec![owner, member]).execute(&rig.pool).await.unwrap();
        assert!(wrong.is_empty(), "{}", wrong.join("\n"));
    }

    async fn rt_ask(rig: &Rig, room: &str, cookie: &str, ask: serde_json::Value) -> serde_json::Value {
        rt_tell(&mut rt_open(rig, room, cookie).await, room, ask).await
    }

    async fn rt_open(rig: &Rig, room: &str, cookie: &str) -> Client {
        use futures_util::SinkExt;
        use tokio_tungstenite::tungstenite::{client::IntoClientRequest, Message as Sent};
        let topic = format!("chat:{room}");
        let mut open = format!("ws://{}/rt", rig.addr).into_client_request().unwrap();
        open.headers_mut().insert("cookie", cookie.parse().unwrap());
        open.headers_mut().insert("x-forwarded-for", format!("test-{}", rand::random::<u64>()).parse().unwrap());
        let (mut ws, _) = tokio_tungstenite::connect_async(open).await.unwrap();
        for frame in [serde_json::json!({ "type": "hello" }), serde_json::json!({ "type": "sub", "rev": 1, "topics": [topic] })] {
            ws.send(Sent::text(frame.to_string())).await.unwrap();
        }
        ws
    }

    async fn rt_tell(ws: &mut Client, room: &str, ask: serde_json::Value) -> serde_json::Value {
        use futures_util::{SinkExt, StreamExt};
        use tokio_tungstenite::tungstenite::Message as Sent;
        let mut said = serde_json::json!({ "rid": "r", "topic": format!("chat:{room}") });
        said.as_object_mut().unwrap().extend(ask.as_object().unwrap().clone());
        ws.send(Sent::text(said.to_string())).await.unwrap();
        let answer = async {
            loop {
                let Sent::Text(text) = ws.next().await.unwrap().unwrap() else { continue };
                let frame: serde_json::Value = serde_json::from_str(&text).unwrap();
                if frame["type"] == "ack" || frame["type"] == "nack" {
                    return frame;
                }
            }
        };
        tokio::time::timeout(Duration::from_secs(60), answer).await.expect("an answer")
    }

    async fn soon() {
        tokio::time::sleep(Duration::from_millis(400)).await;
    }

    async fn apart() -> sqlx::PgConnection {
        use sqlx::Connection;
        sqlx::PgConnection::connect(&std::env::var("TEST_DATABASE_URL").unwrap()).await.unwrap()
    }

    async fn as_deployed() -> PgPool {
        let url = std::env::var("TEST_DATABASE_URL").unwrap();
        sqlx::postgres::PgPoolOptions::new().max_connections(8).acquire_timeout(Duration::from_secs(5)).connect(&url).await.unwrap()
    }

    async fn answers(pool: &PgPool) -> bool {
        matches!(tokio::time::timeout(Duration::from_secs(1), sqlx::query("SELECT 1").execute(pool)).await, Ok(Ok(_)))
    }

    async fn real_pause(ms: u64) {
        tokio::task::spawn_blocking(move || std::thread::sleep(Duration::from_millis(ms))).await.unwrap();
    }

    fn slowed_clock() -> std::sync::mpsc::Sender<()> {
        let (running, over) = std::sync::mpsc::channel();
        tokio::task::spawn_blocking(move || over.recv());
        tokio::time::pause();
        tokio::spawn(async {
            loop {
                real_pause(10).await;
                tokio::time::advance(Duration::from_millis(2)).await;
            }
        });
        running
    }

    struct Lock {
        hold: sqlx::PgConnection,
        eye: sqlx::PgConnection,
        pid: i32,
    }

    impl Lock {
        async fn on(row: &str) -> Lock {
            let (mut hold, eye) = (apart().await, apart().await);
            sqlx::query("BEGIN").execute(&mut hold).await.unwrap();
            let pid = sqlx::query_scalar(&format!("SELECT pg_backend_pid() FROM {row}")).fetch_one(&mut hold).await.unwrap();
            Lock { hold, eye, pid }
        }

        async fn waiter(&mut self) -> Option<(i32, String)> {
            sqlx::query_as("SELECT pid, xact_start::text FROM pg_stat_activity WHERE xact_start IS NOT NULL AND $1 = ANY(pg_blocking_pids(pid)) ORDER BY xact_start LIMIT 1").bind(self.pid).fetch_optional(&mut self.eye).await.unwrap()
        }

        async fn until_waited_for(&mut self, what: &str) -> (i32, String) {
            let until = tokio::time::Instant::now() + PATIENCE;
            loop {
                if let Some(waiter) = self.waiter().await {
                    return waiter;
                }
                assert!(tokio::time::Instant::now() < until, "{what}");
                real_pause(10).await;
            }
        }

        async fn until_behind(&mut self, pid: i32, what: &str) {
            let until = tokio::time::Instant::now() + PATIENCE;
            while !sqlx::query_scalar::<_, bool>("SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid)))").bind(pid).fetch_one(&mut self.eye).await.unwrap() {
                assert!(tokio::time::Instant::now() < until, "{what}");
                real_pause(10).await;
            }
        }

        async fn let_go(mut self) {
            sqlx::query("ROLLBACK").execute(&mut self.hold).await.unwrap();
        }
    }

    async fn until_turned_away(uid: Uuid) {
        use crate::set_aside::testing::turned_away;
        let (before, until) = (turned_away(uid), tokio::time::Instant::now() + PATIENCE);
        while turned_away(uid) == before {
            assert!(tokio::time::Instant::now() < until, "nobody waits for the channel");
            real_pause(5).await;
        }
    }

    #[derive(PartialEq)]
    enum Asked {
        BeforeTheMove,
        AfterTheMove,
    }

    const TRIES: usize = 4;

    fn a_line(text: &str) -> serde_json::Value {
        serde_json::json!({ "type": "say", "text": text })
    }

    async fn until_blocked(pool: &PgPool, server: &str) {
        for _ in 0..60 {
            let free: Option<i32> =
                sqlx::query_scalar("SELECT 1 FROM channels WHERE server = $1 AND name = 'busy' FOR NO KEY UPDATE SKIP LOCKED").bind(server).fetch_optional(pool).await.unwrap();
            if free.is_none() {
                return;
            }
            tokio::time::sleep(Duration::from_millis(25)).await;
        }
        panic!("the inbox rows of a line do not hold the channel");
    }

    impl Desk {
        async fn inbox(&self, user: Uuid) -> Vec<(String, String)> {
            sqlx::query_as("SELECT channel, text FROM notifications WHERE user_id = $1 AND kind = 'chat' AND read_at IS NULL ORDER BY id").bind(user).fetch_all(&self.rig.pool).await.unwrap()
        }

        async fn until_told(&self, user: Uuid, text: &str) {
            let until = tokio::time::Instant::now() + PATIENCE;
            while self.inbox(user).await.last().is_none_or(|(_, last)| last != text) {
                assert!(tokio::time::Instant::now() < until, "no unread row for {text}");
                real_pause(20).await;
            }
        }

        async fn picture(&self) -> Uuid {
            sqlx::query_scalar("INSERT INTO chat_images (id, mime, created_by) VALUES (gen_random_uuid(), 'image/webp', $1) RETURNING id").bind(self.user).fetch_one(&self.rig.pool).await.unwrap()
        }

        async fn stream(&self, channel: &str) -> Vec<String> {
            let kept = self.rig.redis.clone().xrange_all::<_, StreamRangeReply>(room_key(&self.room(channel))).await.unwrap().ids;
            kept.iter().map(|line| line.get::<String>("text").unwrap()).collect()
        }

        async fn shown(&self, channel: &str) -> Vec<String> {
            let texts = |lines: &serde_json::Value| -> Vec<String> { lines.as_array().unwrap().iter().map(|l| l["text"].as_str().unwrap().to_owned()).collect() };
            let (status, _, latest) = latest_of(&self.rig, &format!("/chat/{}/before", self.room(channel)), Some(&self.cookie)).await;
            assert_eq!(status, 200, "{channel}");
            let messages: serde_json::Value =
                reqwest::Client::new().get(format!("{}/{}/messages", self.api, self.server)).header("cookie", &self.cookie).send().await.unwrap().json().await.unwrap();
            assert_eq!(texts(&latest["lines"]), texts(&messages[channel]), "{channel}: both ways to load it agree");
            texts(&latest["lines"])
        }

        async fn uid(&self, channel: &str) -> Uuid {
            sqlx::query_scalar("SELECT uid FROM channels WHERE server = $1 AND name = $2").bind(&self.server).bind(channel).fetch_one(&self.rig.pool).await.unwrap()
        }

        async fn line_there(&self, channel: &str, text: &str, kept: bool) -> String {
            let (room, uid) = (self.room(channel), self.user.to_string());
            let id = say_in(&self.rig.redis, &room, &[("from", "someone"), ("text", text), ("v", "1"), ("uid", &uid)]).await;
            if kept {
                history::store(&self.rig.pool, &self.key(channel).await, &id, ("someone", Some(self.user)), text, None, (None, None), true, &[], None, &[]).await.unwrap();
            }
            id
        }

        async fn say_held(&self, channel: &str, text: &str, meanwhile: impl std::future::Future<Output = ()>) -> serde_json::Value {
            let picture = self.picture().await;
            let room = self.room(channel);
            let mut ws = rt_open(&self.rig, &room, &self.cookie).await;
            heard_until(&mut ws, "the channel opens", |f| f["type"] == "subbed").await;
            let mut held = Lock::on(&format!("chat_images WHERE id = '{picture}' FOR UPDATE")).await;
            let say = rt_tell(&mut ws, &room, serde_json::json!({ "type": "say", "text": text, "images": [picture] }));
            let meanwhile = async {
                held.until_waited_for("the line does not wait for its picture").await;
                meanwhile.await;
                held.let_go().await;
            };
            tokio::join!(say, meanwhile).0
        }

        async fn say_plain(&self, channel: &str, text: &str) -> String {
            let said = rt_ask(&self.rig, &self.room(channel), &self.cookie, serde_json::json!({ "type": "say", "text": text })).await;
            assert_eq!(said["type"], "ack", "{said}");
            said["id"].as_str().unwrap().to_owned()
        }

        async fn while_renaming(&self, from: &str, to: &str, asked: Asked, ask: impl std::future::Future<Output = serde_json::Value>) -> serde_json::Value {
            use sqlx::Connection;
            let uid = self.uid(from).await;
            let (moved, once_moved) = tokio::sync::oneshot::channel();
            let mut other = apart().await;
            let mut tx = other.begin().await.unwrap();
            sqlx::query(&format!("UPDATE channels SET name = $3, {} WHERE server = $1 AND name = $2", crate::set_aside::RENAME_KEEPS_KEY)).bind(&self.server).bind(from).bind(to).execute(&mut *tx).await.unwrap();
            let ask = async {
                if asked == Asked::AfterTheMove {
                    once_moved.await.unwrap();
                }
                ask.await
            };
            let rest = async {
                if asked == Asked::BeforeTheMove {
                    until_turned_away(uid).await;
                }
                crate::set_aside::move_stream(&self.rig.redis, &self.room(from), &self.room(to)).await.ok().unwrap();
                let _ = moved.send(());
                until_turned_away(uid).await;
                tx.commit().await.unwrap();
            };
            tokio::join!(ask, rest).0
        }

        async fn delete(&self, path: String) -> serde_json::Value {
            serde_json::json!(self.ask(reqwest::Method::DELETE, &path, serde_json::json!({})).await)
        }

        async fn reacted(&self, id: &str) -> Vec<String> {
            self.kept_in("chat_reactions l", "l.line_id", id).await
        }
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn rename_race_a_line_goes_with_its_channel() {
        for persist in [false, true] {
            let desk = Desk::with("rrl", persist).await;
            assert_eq!(desk.add("old", "text").await, 201);
            desk.say_plain("old", "one").await;
            let said = desk
                .say_held("old", "two", async {
                    assert_eq!(desk.rename("old", "new").await, 200);
                    assert_eq!(desk.add("old", "text").await, 201);
                })
                .await;
            assert_eq!(said["type"], "ack", "{said}");
            desk.say_plain("new", "three").await;
            assert_eq!(desk.stream("old").await, <[String; 0]>::default(), "persist {persist}: a new channel under the old name never has the line");
            assert_eq!(desk.shown("old").await, <[String; 0]>::default(), "persist {persist}");
            assert_eq!(desk.shown("new").await, ["one", "two", "three"], "persist {persist}: an accepted line is in its channel once, in order");
            if persist {
                soon().await;
                assert_eq!(desk.rows(said["id"].as_str().unwrap()).await, [desk.room("new")], "the stream and the kept row have one id");
            }
            desk.close().await;
        }
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn rename_race_a_line_survives_a_rename_there_and_back() {
        let desk = Desk::with("rrb", false).await;
        assert_eq!(desk.add("old", "text").await, 201);
        let said = desk
            .say_held("old", "words", async {
                assert_eq!(desk.rename("old", "new").await, 200);
                assert_eq!(desk.rename("new", "old").await, 200);
            })
            .await;
        assert_eq!(said["type"], "ack", "{said}");
        assert_eq!(desk.shown("old").await, ["words"]);
        assert_eq!(desk.rename("old", "new").await, 200);
        assert_eq!(desk.shown("new").await, ["words"]);
        desk.close().await;
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn rename_race_a_line_waits_for_a_rename_under_way() {
        for persist in [false, true] {
            let desk = Desk::with("rrw", persist).await;
            assert_eq!(desk.add("old", "text").await, 201);
            let (room, uid) = (desk.room("old"), desk.uid("old").await);
            let say = rt_ask(&desk.rig, &room, &desk.cookie, a_line("words"));
            let mut tx = desk.rig.pool.begin().await.unwrap();
            sqlx::query("UPDATE channels SET name = 'new' WHERE server = $1 AND name = 'old'").bind(&desk.server).execute(&mut *tx).await.unwrap();
            crate::set_aside::move_stream(&desk.rig.redis, &desk.room("old"), &desk.room("new")).await.ok().unwrap();
            let commit = async {
                until_turned_away(uid).await;
                tx.commit().await.unwrap();
            };
            let said = tokio::join!(say, commit).0;
            assert_eq!(said["type"], "ack", "{said}");
            assert_eq!(desk.shown("new").await, ["words"], "persist {persist}");
            assert_eq!(desk.stream("old").await, <[String; 0]>::default(), "persist {persist}");
            desk.close().await;
        }
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn rename_race_a_line_to_a_channel_deleted_meanwhile_is_refused() {
        for persist in [false, true] {
            let desk = Desk::with("rrd", persist).await;
            assert_eq!(desk.add("old", "text").await, 201);
            let said = desk.say_held("old", "words", async { assert_eq!(desk.remove("old").await, 204) }).await;
            assert_eq!((said["type"].as_str(), said["error"].as_str()), (Some("nack"), Some("chat is busy, try again")), "persist {persist}: {said}");
            assert_eq!(desk.stream("old").await, <[String; 0]>::default(), "persist {persist}");
            let said = desk
                .say_held("general", "still here", async {
                    assert_eq!(desk.add("old", "text").await, 201);
                })
                .await;
            assert_eq!(said["type"], "ack", "{said}");
            assert_eq!(desk.shown("old").await, <[String; 0]>::default(), "persist {persist}");
            desk.close().await;
        }
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn rename_race_a_reaction_goes_with_its_channel() {
        for persist in [false, true] {
            let desk = Desk::with("rrr", persist).await;
            assert_eq!(desk.add("old", "text").await, 201);
            let id = desk.line_there("old", "words", persist).await;
            let room = desk.room("old");
            let mut held = Lock::on(&format!("pg_advisory_xact_lock(7310, hashtext('{} {id}'))", desk.key("old").await)).await;
            let (waits, reaction_waits) = tokio::sync::oneshot::channel();
            let react = |on: bool| serde_json::json!({ "type": "react", "id": id, "emoji": "🔥", "on": on });
            let on = rt_ask(&desk.rig, &room, &desk.cookie, react(true));
            let rename = async {
                reaction_waits.await.unwrap();
                assert_eq!(desk.rename("old", "new").await, 200);
            };
            let let_go = async {
                let (reaction, _) = held.until_waited_for("the reaction does not wait for its line").await;
                waits.send(()).unwrap();
                held.until_behind(reaction, "a rename does not wait for a reaction").await;
                held.let_go().await;
            };
            let (on, ..) = tokio::join!(on, rename, let_go);
            assert_eq!(on["type"], "ack", "{on}");
            assert_eq!(desk.reacted(&id).await, [desk.room("new")], "persist {persist}: the reaction is with the line");

            let room = desk.room("new");
            let off = desk.while_renaming("new", "again", Asked::BeforeTheMove, rt_ask(&desk.rig, &room, &desk.cookie, react(false))).await;
            assert_eq!(off["type"], "ack", "{off}");
            assert_eq!(desk.reacted(&id).await, <[String; 0]>::default(), "persist {persist}: a reaction taken off is off");
            desk.close().await;
        }
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn rename_race_a_deleted_line_is_gone_from_its_channel() {
        for persist in [false, true] {
            let desk = Desk::with("rrg", persist).await;
            assert_eq!(desk.add("old", "text").await, 201);
            let id = desk.line_there("old", "words", persist).await;
            desk.line_there("old", "stays", persist).await;
            assert_eq!(desk.ask(reqwest::Method::POST, &format!("channels/old/pins/{id}"), serde_json::json!({})).await / 100, 2);
            reactions::set_line(&desk.rig.pool, &desk.key("old").await, &id, desk.user, "🔥", true).await.unwrap();
            let gone = desk.while_renaming("old", "new", Asked::BeforeTheMove, desk.delete(format!("channels/old/messages/{id}"))).await;
            assert_eq!(gone, 204);
            assert_eq!(desk.shown("new").await, ["stays"], "persist {persist}: a deleted line stays deleted");
            assert_eq!(desk.rows(&id).await.len(), 0);
            assert_eq!(desk.reacted(&id).await.len(), 0);
            let pins: i64 = sqlx::query_scalar("SELECT count(*) FROM channel_pins WHERE server = $1").bind(&desk.server).fetch_one(&desk.rig.pool).await.unwrap();
            assert_eq!(pins, 0, "persist {persist}: and off the pins");
            desk.close().await;
        }
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn a_lines_id_has_one_form_wherever_it_is_taken() {
        use reqwest::Method;
        let desk = Desk::with("oneid", true).await;
        assert_eq!(desk.add("talk", "text").await, 201);
        let (room, uid) = (desk.room("talk"), desk.uid("talk").await);
        let id = desk.line_there("talk", "words", true).await;
        let (ms, seq) = id.split_once('-').unwrap();
        let forms = [id.clone(), format!("0{id}"), format!("{ms}-0{seq}")];
        let one = [room.clone()];
        let react = |form: &str, on: bool| rt_ask(&desk.rig, &room, &desk.cookie, serde_json::json!({ "type": "react", "id": form, "emoji": "🔥", "on": on }));
        let reactions = async || sqlx::query_scalar::<_, String>("SELECT line_id FROM chat_reactions WHERE channel = $1").bind(desk.key("talk").await).fetch_all(&desk.rig.pool).await.unwrap();
        let pins = async || sqlx::query_scalar::<_, String>("SELECT message_id FROM channel_pins WHERE server = $1").bind(&desk.server).fetch_all(&desk.rig.pool).await.unwrap();
        let mut wrong = Vec::new();

        for form in &forms {
            assert_eq!(react(form, true).await["type"], "ack", "{form}");
            assert_eq!(desk.ask(Method::POST, &format!("channels/talk/pins/{form}"), serde_json::json!({})).await / 100, 2, "{form}");
        }
        let kept = (reactions().await, pins().await);
        if kept != (vec![id.clone()], vec![id.clone()]) {
            wrong.push(format!("one reaction and one pin of {id}: {kept:?}"));
        }
        assert_eq!(react(&forms[2], false).await["type"], "ack");
        if desk.reacted(&id).await != <[String; 0]>::default() {
            wrong.push("a reaction taken off is off".into());
        }
        assert_eq!(desk.ask(Method::DELETE, &format!("channels/talk/pins/{}", forms[1]), serde_json::json!({})).await, 204);
        if pins().await.contains(&id) {
            wrong.push("a pin taken off is off".into());
        }

        let reply = rt_ask(&desk.rig, &room, &desk.cookie, serde_json::json!({ "type": "say", "text": "answer", "reply": forms[1] })).await;
        assert_eq!(reply["type"], "ack", "{reply}");
        let (status, _, around) = latest_of(&desk.rig, &format!("/chat/{room}/around/{}", forms[1]), Some(&desk.cookie)).await;
        assert_eq!((status, &around["lines"][0]["id"], &around["lines"][1]["reply"]["id"]), (200, &serde_json::json!(id), &serde_json::json!(id)), "{around}");

        assert_eq!(desk.ask(Method::POST, &format!("channels/talk/messages/{}/embed/hide", forms[1]), serde_json::json!({})).await, 204);
        if desk.kept_in("chat_embeds l", "l.hidden AND l.line_id", &id).await != one {
            wrong.push("a hidden link card is hidden".into());
        }

        assert_eq!(desk.delete(format!("channels/talk/messages/{}", forms[1])).await, 204);
        let left = (desk.stream("talk").await, desk.rows(&id).await, was_deleted(&desk.rig.redis, uid, &id).await.unwrap());
        if left != (vec!["answer".to_owned()], vec![], true) {
            wrong.push(format!("a deleted line is gone from the stream and the table, and noted: {left:?}"));
        }
        desk.close().await;
        assert!(wrong.is_empty(), "{}", wrong.join("\n"));
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn rename_race_a_hidden_link_card_stays_hidden() {
        let desk = Desk::with("rrh", true).await;
        assert_eq!(desk.add("old", "text").await, 201);
        let id = desk.line_there("old", "words", true).await;
        sqlx::query("INSERT INTO chat_embeds (channel, line_id, embed) VALUES ($1, $2, '{}')").bind(desk.key("old").await).bind(&id).execute(&desk.rig.pool).await.unwrap();
        let hide = async { serde_json::json!(desk.ask(reqwest::Method::POST, &format!("channels/old/messages/{id}/embed/hide"), serde_json::json!({})).await) };
        assert_eq!(desk.while_renaming("old", "new", Asked::AfterTheMove, hide).await, 204);
        assert_eq!(desk.kept_in("chat_embeds l", "l.hidden AND l.line_id", &id).await, [desk.room("new")]);
        desk.close().await;
    }

    #[tokio::test]
    #[ignore]
    async fn busy_channel_a_line_does_not_wait_for_the_inbox_of_the_line_before() {
        let _clock = slowed_clock();
        let desk = Desk::wide("bci").await;
        assert_eq!(desk.add("busy", "text").await, 201);
        let (reader, _) = talker(&desk.rig.pool, &desk.server, "bcr").await;
        let (writer, writes) = talker(&desk.rig.pool, &desk.server, "bcw").await;
        let (busy, calm) = (desk.room("busy"), desk.room("calm"));
        let first = desk.say_plain("busy", "first").await;
        desk.until_told(reader, "first").await;
        assert_eq!(desk.inbox(reader).await, [(busy.clone(), "first".to_owned())]);

        let mut held = None;
        for _ in 0..TRIES {
            let mut slow = Lock::on(&format!("users WHERE id = '{reader}' FOR UPDATE")).await;
            assert_eq!(rt_ask(&desk.rig, &busy, &writes, a_line("held")).await["type"], "ack");
            let rows = slow.until_waited_for("the inbox rows of a line do not wait for the reader").await;
            let free: (bool, bool) = sqlx::query_as(
                "WITH line AS (SELECT 1 FROM channels WHERE server = $1 AND name = 'busy' FOR KEY SHARE SKIP LOCKED),
                 rename AS (SELECT 1 FROM channels WHERE server = $1 AND name = 'busy' FOR NO KEY UPDATE SKIP LOCKED)
                 SELECT EXISTS (SELECT 1 FROM line), EXISTS (SELECT 1 FROM rename)",
            )
            .bind(&desk.server)
            .fetch_one(&desk.rig.pool)
            .await
            .unwrap();
            let still = slow.waiter().await == Some(rows);
            slow.let_go().await;
            if still {
                held = Some(free);
                break;
            }
        }
        assert_eq!(held, Some((true, false)), "inbox rows that wait let other lines into the channel, and hold up a rename");

        let channel = format!("channels WHERE server = '{}' AND name = 'busy' FOR NO KEY UPDATE", desk.server);
        let mut ws = rt_open(&desk.rig, &busy, &desk.cookie).await;
        heard_until(&mut ws, "the channel opens", |f| f["type"] == "subbed").await;
        let mut slow = Lock::on(&channel).await;
        let said = rt_tell(&mut ws, &busy, a_line("beside")).await;
        assert_eq!(said["type"], "ack", "{said}");
        slow.until_waited_for("a line is answered before its own inbox rows are written").await;
        let mut react = serde_json::json!({ "type": "react", "id": said["id"], "emoji": "🔥", "on": true });
        assert_eq!(rt_tell(&mut ws, &busy, react.clone()).await["type"], "ack", "a reaction");
        assert_eq!(desk.delete(format!("channels/busy/messages/{first}")).await, 204);
        slow.let_go().await;
        assert_eq!(rt_ask(&desk.rig, &busy, &writes, a_line("last")).await["type"], "ack");
        desk.until_told(reader, "last").await;
        assert_eq!(desk.inbox(reader).await, [(busy.clone(), "last".to_owned())], "one unread row an inbox");

        react["on"] = false.into();
        let mut renamed = 503;
        for _ in 0..TRIES {
            let mut slow = Lock::on(&channel).await;
            let done = std::cell::Cell::new(false);
            let rename = async {
                let status = desk.rename("busy", "calm").await;
                done.set(true);
                status
            };
            let meanwhile = async {
                while slow.waiter().await.is_none() {
                    assert!(!done.get(), "a rename waits for the inbox rows");
                }
                assert_eq!(rt_tell(&mut ws, &busy, react.clone()).await["type"], "ack", "a reaction with a rename waiting");
                slow.let_go().await;
            };
            renamed = tokio::join!(rename, meanwhile).0;
            if renamed != 503 {
                break;
            }
        }
        assert_eq!(renamed, 200);
        assert_eq!(desk.inbox(reader).await, [(calm, "last".to_owned())]);
        let shown: Vec<String> = desk.shown("calm").await.into_iter().filter(|text| text != "held").collect();
        assert_eq!(shown, ["beside", "last"]);
        desk.close_with(&[reader, writer]).await;
    }

    #[tokio::test]
    #[ignore]
    async fn busy_channel_lines_at_once_are_one_unread_row_and_leave_the_database_to_others() {
        let _clock = slowed_clock();
        let desk = Desk::wide("bco").await;
        assert_eq!(desk.add("busy", "text").await, 201);
        let (reader, _) = talker(&desk.rig.pool, &desk.server, "bcq").await;
        let (pool, redis, actor) = (desk.rig.pool.clone(), desk.rig.redis.clone(), desk.user);
        let uid = desk.uid("busy").await;
        let tell = |n: usize| {
            let (pool, redis) = (pool.clone(), redis.clone());
            let line = crate::notify::Line::Said { channel: uid, id: format!("{n}-0") };
            tokio::spawn(async move { crate::notify::channel_line(&pool, &redis, &line, actor, &format!("line {n}"), &[], &[]).await })
        };
        let mut free = false;
        for _ in 0..TRIES {
            let mut held = Lock::on(&format!("users WHERE id = '{reader}' FOR UPDATE")).await;
            let first = tell(0);
            while !first.is_finished() && held.waiter().await.is_none() {
                real_pause(10).await;
            }
            let rest: Vec<_> = (1..12).map(tell).collect();
            for _ in 0..10 {
                real_pause(30).await;
                sqlx::query("SELECT 1").execute(&pool).await.unwrap();
            }
            free = !first.is_finished();
            let waited = rest.iter().all(|line| !line.is_finished());
            held.let_go().await;
            for told in std::iter::once(first).chain(rest) {
                told.await.unwrap();
            }
            if free {
                assert!(waited, "a line's inbox rows wait for those of the line before");
                break;
            }
        }
        assert!(free, "inbox rows that wait took every connection");
        assert_eq!(desk.inbox(reader).await, [(desk.room("busy"), "line 11".to_owned())]);
        desk.close_with(&[reader]).await;
    }

    impl Desk {
        async fn notices(&self, user: Uuid) -> Vec<(String, String)> {
            sqlx::query_as("SELECT kind, text FROM notifications WHERE user_id = $1 ORDER BY id").bind(user).fetch_all(&self.rig.pool).await.unwrap()
        }

        async fn notice_ids(&self, user: Uuid, text: &str) -> Vec<i64> {
            sqlx::query_scalar("SELECT id FROM notifications WHERE user_id = $1 AND text = $2 ORDER BY id").bind(user).bind(text).fetch_all(&self.rig.pool).await.unwrap()
        }

        async fn name_of(&self, user: Uuid) -> String {
            sqlx::query_scalar("SELECT name FROM users WHERE id = $1").bind(user).fetch_one(&self.rig.pool).await.unwrap()
        }

        async fn until_noticed(&self, user: Uuid, kind: &str, text: &str) {
            let until = tokio::time::Instant::now() + PATIENCE;
            while !self.notices(user).await.iter().any(|(k, t)| k == kind && t == text) {
                assert!(tokio::time::Instant::now() < until, "no {kind} row for {text}");
                real_pause(20).await;
            }
        }

        async fn told_gone(&self, name: &str) -> Vec<i64> {
            let news: StreamRangeReply = self.rig.redis.clone().xrevrange_count(crate::presence::EVENTS_KEY, "+", "-", 1000).await.unwrap();
            let gone = news.ids.iter().filter(|e| e.get::<String>("type").as_deref() == Some("notify_removed")).filter_map(|e| e.get::<String>("to"));
            let mut ids: Vec<i64> = gone.flat_map(|to| serde_json::from_str::<HashMap<String, Vec<i64>>>(&to).unwrap().remove(name).unwrap_or_default()).collect();
            ids.sort();
            ids
        }

        async fn old_notice(&self, user: Uuid, kind: &str, text: &str, channel: &str, after_secs: f64) {
            sqlx::query("INSERT INTO notifications (user_id, kind, actor_id, text, channel, at) VALUES ($1, $2, $3, $4, $5, now() + make_interval(secs => $6))")
                .bind(user)
                .bind(kind)
                .bind(self.user)
                .bind(text)
                .bind(self.room(channel))
                .bind(after_secs)
                .execute(&self.rig.pool)
                .await
                .unwrap();
        }
    }

    fn rows_of(rows: &[(&str, &str)]) -> Vec<(String, String)> {
        rows.iter().map(|(kind, text)| ((*kind).to_owned(), (*text).to_owned())).collect()
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn line_rows_go_with_the_line_they_are_about() {
        let desk = Desk::wide("lra").await;
        for channel in ["plans", "other"] {
            assert_eq!(desk.add(channel, "text").await, 201);
        }
        let (named, _) = talker(&desk.rig.pool, &desk.server, "lrn").await;
        let (left, _) = talker(&desk.rig.pool, &desk.server, "lrl").await;
        let (named_as, left_as) = (desk.name_of(named).await, desk.name_of(left).await);
        let first = desk.say("plans", "stays").await;
        desk.until_noticed(left, "chat", "stays").await;
        desk.until_noticed(named, "chat", "stays").await;
        sqlx::query("UPDATE notifications SET read_at = now() WHERE user_id = ANY($1)").bind(vec![named, left]).execute(&desk.rig.pool).await.unwrap();
        let words = format!("@{named_as} goes");
        let second = desk.say("plans", &words).await;
        desk.until_noticed(named, "mention", &words).await;
        desk.until_noticed(left, "chat", &words).await;
        desk.say("other", &words).await;
        let until = tokio::time::Instant::now() + PATIENCE;
        while desk.notices(left).await.len() < 3 {
            assert!(tokio::time::Instant::now() < until, "no row from the other channel");
            real_pause(20).await;
        }
        let (theirs, lefts) = (desk.notice_ids(named, &words).await, desk.notice_ids(left, &words).await);
        sqlx::query("DELETE FROM memberships WHERE user_id = $1").bind(left).execute(&desk.rig.pool).await.unwrap();
        assert_eq!(desk.rename("plans", "ideas").await, 200);

        assert_eq!(desk.delete(format!("channels/ideas/messages/{second}")).await, 204);
        let after = (desk.notices(named).await, desk.notices(left).await);
        let told = (desk.told_gone(&named_as).await, desk.told_gone(&left_as).await);
        assert_eq!(desk.delete(format!("channels/ideas/messages/{first}")).await, 204);
        let last = desk.notices(left).await;
        desk.close_with(&[named, left]).await;
        let elsewhere = after.0.last().cloned().unwrap_or_default().0;
        assert_eq!(after.0, rows_of(&[("chat", "stays"), (&elsewhere, &words)]), "only the row from the other channel is left of the words");
        assert_eq!(after.1, rows_of(&[("chat", "stays"), ("chat", &words)]), "also for someone who left the group");
        assert_eq!(told, (vec![theirs[0]], vec![lefts[0]]), "open pages hear which rows are gone");
        assert_eq!(last, rows_of(&[("chat", &words)]), "a read row goes too");
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn line_rows_are_not_written_for_a_line_that_is_gone_already() {
        let desk = Desk::wide("lrb").await;
        assert_eq!(desk.add("busy", "text").await, 201);
        let (named, _) = talker(&desk.rig.pool, &desk.server, "lrm").await;
        let (other, _) = talker(&desk.rig.pool, &desk.server, "lro").await;
        let words = format!("@{} hello", desk.name_of(named).await);

        let mut slow = Lock::on(&format!("users WHERE id = '{named}' FOR UPDATE")).await;
        let id = desk.say_plain("busy", &words).await;
        slow.until_waited_for("the mention rows do not wait for the reader").await;
        let gone = desk.delete(format!("channels/busy/messages/{id}"));
        let let_go = async {
            soon().await;
            slow.let_go().await;
        };
        let (gone, ()) = tokio::join!(gone, let_go);
        assert_eq!(gone, 204);

        let mut slow = Lock::on(&format!("channels WHERE server = '{}' AND name = 'busy' FOR NO KEY UPDATE", desk.server)).await;
        let id = desk.say_plain("busy", "quick").await;
        slow.until_waited_for("the chat rows do not wait for the channel").await;
        let quick = desk.delete(format!("channels/busy/messages/{id}")).await;
        slow.let_go().await;
        assert_eq!(quick, 204);
        for _ in 0..3 {
            soon().await;
        }
        let left = (desk.notices(named).await, desk.notices(other).await);
        desk.close_with(&[named, other]).await;
        assert_eq!(left, (vec![], vec![]));
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn line_rows_from_before_go_only_when_it_is_certain() {
        let desk = Desk::wide("lrc").await;
        assert_eq!(desk.add("plans", "text").await, 201);
        let (reader, _) = talker(&desk.rig.pool, &desk.server, "lrr").await;
        let long = "é".repeat(200);
        let cut = |chars: usize| long.chars().take(chars).collect::<String>();
        let mut ids = Vec::new();
        for text in [long.as_str(), "twice", "twice", "slow"] {
            ids.push(desk.line_there("plans", text, true).await);
        }
        for (kind, text, channel, after) in [
            ("chat", cut(140), "plans", 0.5),
            ("mention", cut(120), "plans", 0.5),
            ("chat", cut(140), "general", 0.5),
            ("chat", "twice".to_owned(), "plans", 1.0),
            ("chat", "slow".to_owned(), "plans", 3600.0),
        ] {
            desk.old_notice(reader, kind, &text, channel, after).await;
        }
        let mut steps = Vec::new();
        for id in &ids {
            assert_eq!(desk.delete(format!("channels/plans/messages/{id}")).await, 204);
            steps.push(desk.notices(reader).await);
        }
        desk.close_with(&[reader]).await;
        let elsewhere = cut(140);
        let both = rows_of(&[("chat", &elsewhere), ("chat", "twice"), ("chat", "slow")]);
        let one = rows_of(&[("chat", &elsewhere), ("chat", "slow")]);
        assert_eq!(steps[0], both, "the words, the writer, the channel and the moment fit");
        assert_eq!(steps[1], both, "another line with the same words is still there");
        assert_eq!(steps[2], one, "the last line with those words is gone");
        assert_eq!(steps[3], one, "a row from another moment is about another line");
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn busy_channel_a_pin_and_a_delete_at_once_leave_no_pin() {
        use sqlx::Connection;
        let desk = Desk::wide("bcp").await;
        assert_eq!(desk.add("busy", "text").await, 201);
        let id = desk.say_plain("busy", "words").await;
        soon().await;
        let mut other = apart().await;
        let mut slow = other.begin().await.unwrap();
        sqlx::query("SELECT 1 FROM users WHERE id = $1 FOR UPDATE").bind(desk.user).execute(&mut *slow).await.unwrap();
        let path = format!("channels/busy/pins/{id}");
        let pin = desk.ask(reqwest::Method::POST, &path, serde_json::json!({}));
        let delete = async {
            until_blocked(&desk.rig.pool, &desk.server).await;
            desk.delete(format!("channels/busy/messages/{id}")).await
        };
        let let_go = async {
            soon().await;
            soon().await;
            slow.rollback().await.unwrap();
        };
        let (pinned, deleted, ()) = tokio::join!(pin, delete, let_go);
        assert_eq!((pinned / 100, deleted), (2, serde_json::json!(204)));
        let pins: i64 = sqlx::query_scalar("SELECT count(*) FROM channel_pins WHERE server = $1").bind(&desk.server).fetch_one(&desk.rig.pool).await.unwrap();
        assert_eq!(pins, 0, "a deleted line is on no pins");
        desk.close().await;
    }

    async fn until_one_waits(pool: &PgPool, holder: i32) {
        for _ in 0..200 {
            let waits: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid)))").bind(holder).fetch_one(pool).await.unwrap();
            if waits {
                return;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        panic!("nobody waits");
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn pinning_a_message_and_deleting_it_take_turns() {
        let mut wrong = Vec::new();
        for (sealed, pin_first) in [(false, false), (false, true), (true, false), (true, true)] {
            let desk = Desk::wide("ptt").await;
            assert_eq!(desk.add("busy", "text").await, 201);
            let id = if sealed {
                let id: i64 = sqlx::query_scalar("INSERT INTO sealed_lines (server, channel, from_id, epoch, v, env, mid) VALUES ($1, 'busy', $2, 1, 1, '{}', $3) RETURNING id")
                    .bind(&desk.server)
                    .bind(desk.user)
                    .bind(&rand::random::<[u8; 16]>()[..])
                    .fetch_one(&desk.rig.pool)
                    .await
                    .unwrap();
                format!("s{id}")
            } else {
                desk.line_there("busy", "words", true).await
            };
            let uid = desk.uid("busy").await;
            let row = if pin_first { format!("users WHERE id = '{}' FOR UPDATE", desk.user) } else { format!("channels WHERE uid = '{uid}' FOR KEY SHARE") };
            let mut slow = Lock::on(&row).await;
            let path = format!("channels/busy/pins/{id}");
            let pin = desk.ask(reqwest::Method::POST, &path, serde_json::json!({}));
            let (waits, pin_waits) = tokio::sync::oneshot::channel();
            let (done, deleted_first) = tokio::sync::oneshot::channel();
            let delete = async {
                pin_waits.await.unwrap();
                let deleted = desk.delete(format!("channels/busy/messages/{id}")).await;
                let _ = done.send(());
                deleted
            };
            let let_go = async {
                slow.until_waited_for("the pin does not wait").await;
                waits.send(()).unwrap();
                if pin_first {
                    until_turned_away(uid).await;
                } else {
                    deleted_first.await.unwrap();
                }
                slow.let_go().await;
            };
            let (pinned, deleted, ()) = tokio::join!(pin, delete, let_go);
            assert_eq!(deleted, 204);
            let pins: i64 = sqlx::query_scalar("SELECT count(*) FROM channel_pins WHERE server = $1").bind(&desk.server).fetch_one(&desk.rig.pool).await.unwrap();
            if pins != 0 || (!pin_first && pinned != 404) {
                wrong.push(format!("sealed {sealed}, pin first {pin_first}: the pin answered {pinned}, {pins} pins"));
            }
            desk.close().await;
        }
        assert!(wrong.is_empty(), "{}", wrong.join("\n"));
    }

    #[tokio::test]
    #[ignore]
    async fn busy_channel_lines_waiting_for_a_rename_leave_the_database_to_others() {
        let _clock = slowed_clock();
        let desk = Desk::wide("bcw").await;
        assert_eq!(desk.add("busy", "text").await, 201);
        let mut people = Vec::new();
        for _ in 0..12 {
            people.push(talker(&desk.rig.pool, &desk.server, "bct").await);
        }
        let room = desk.room("busy");
        let mut other = apart().await;
        let mut tx = sqlx::Connection::begin(&mut other).await.unwrap();
        sqlx::query("UPDATE channels SET name = 'calm' WHERE server = $1 AND name = 'busy'").bind(&desk.server).execute(&mut *tx).await.unwrap();
        let answered = std::sync::atomic::AtomicUsize::new(0);
        let lines = futures_util::future::join_all(people.iter().enumerate().map(|(n, (_, cookie))| {
            let (rig, room, answered) = (&desk.rig, &room, &answered);
            async move {
                let said = rt_ask(rig, room, cookie, a_line(&format!("line {n}"))).await;
                answered.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                said
            }
        }));
        let meanwhile = async {
            soon().await;
            soon().await;
            let waiting = || answered.load(std::sync::atomic::Ordering::Relaxed) == 0;
            let free = sqlx::query("SELECT 1").execute(&desk.rig.pool).await.is_ok() && waiting();
            let elsewhere = free && rt_ask(&desk.rig, &desk.room("general"), &desk.cookie, a_line("elsewhere")).await["type"] == "ack" && waiting();
            crate::set_aside::move_stream(&desk.rig.redis, &room, &desk.room("calm")).await.ok().unwrap();
            tx.commit().await.unwrap();
            (free, elsewhere)
        };
        let (said, (free, elsewhere)) = tokio::join!(lines, meanwhile);
        assert!(free, "lines that wait took every connection");
        assert!(elsewhere, "a line in another channel waited");
        assert!(said.iter().all(|s| s["type"] == "ack"), "{said:?}");
        let mut kept = desk.stream("calm").await;
        let mut sent: Vec<String> = (0..12).map(|n| format!("line {n}")).collect();
        kept.sort();
        sent.sort();
        assert_eq!(kept, sent, "each line once");
        desk.close_with(&people.iter().map(|p| p.0).collect::<Vec<_>>()).await;
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn busy_channel_a_long_rename_refuses_the_line_and_sending_again_says_it_once() {
        let desk = Desk::wide("bcl").await;
        assert_eq!(desk.add("busy", "text").await, 201);
        let id = desk.say_plain("busy", "before").await;
        let room = desk.room("busy");
        let mut other = apart().await;
        let mut tx = sqlx::Connection::begin(&mut other).await.unwrap();
        sqlx::query("UPDATE channels SET name = 'calm' WHERE server = $1 AND name = 'busy'").bind(&desk.server).execute(&mut *tx).await.unwrap();
        let mut line = a_line("words");
        line["key"] = serde_json::json!(Uuid::from_u128(rand::random()));
        let say = tokio::time::timeout(Duration::from_secs(8), rt_ask(&desk.rig, &room, &desk.cookie, line.clone()));
        let delete = tokio::time::timeout(Duration::from_secs(8), desk.delete(format!("channels/busy/messages/{id}")));
        let (said, deleted) = tokio::join!(say, delete);
        tx.rollback().await.unwrap();
        let said = said.expect("a line waits without an end");
        assert_eq!((said["type"].as_str(), said["error"].as_str()), (Some("nack"), Some("chat is busy, try again")), "{said}");
        assert_eq!(deleted.expect("a delete waits without an end"), 503);
        assert_eq!(desk.stream("busy").await, ["before"], "a refused line is not there");
        for _ in 0..2 {
            assert_eq!(rt_ask(&desk.rig, &room, &desk.cookie, line.clone()).await["type"], "ack");
        }
        assert_eq!(desk.stream("busy").await, ["before", "words"]);
        desk.close().await;
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn busy_channel_holds_never_take_every_connection() {
        let desk = Desk::wide("bch").await;
        let room = desk.room("general");
        let holders: Vec<_> = (0..8)
            .map(|_| {
                let (pool, room) = (desk.rig.pool.clone(), room.clone());
                tokio::spawn(async move {
                    let _held = held_by_name(&pool, &room).await;
                    std::future::pending::<()>().await
                })
            })
            .collect();
        tokio::time::sleep(Duration::from_millis(200)).await;
        let free = answers(&desk.rig.pool).await;
        holders.iter().for_each(|h| h.abort());
        assert!(free, "lines held up by redis took every connection");
        desk.say_plain("general", "words").await;
        desk.close().await;
    }

    async fn kept_in(rig: &Rig, room: &str) -> usize {
        rig.redis.clone().xrange_all::<_, StreamRangeReply>(room_key(room)).await.unwrap().ids.len()
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn send_again_a_chat_line_with_its_key_is_said_once() {
        let rig = rig().await;
        let (room, server) = talk_room(&rig.pool, "sk").await;
        let (ann, ann_cookie) = talker(&rig.pool, &server, "ska").await;
        let (bob, bob_cookie) = talker(&rig.pool, &server, "skb").await;
        let (old, old_cookie) = talker(&rig.pool, &server, "sko").await;
        let key = Uuid::from_u128(rand::random()).to_string();
        let line = |text: &str| serde_json::json!({ "type": "say", "text": text, "key": key });

        let first = rt_ask(&rig, &room, &ann_cookie, line("hello")).await;
        let again = rt_ask(&rig, &room, &ann_cookie, line("hello")).await;
        let once = kept_in(&rig, &room).await;
        let other = rt_ask(&rig, &room, &bob_cookie, line("mine")).await;
        let with_bob = kept_in(&rig, &room).await;
        for _ in 0..2 {
            assert_eq!(rt_ask(&rig, &room, &old_cookie, a_line("old page")).await["type"], "ack");
        }
        let with_old = kept_in(&rig, &room).await;
        remove_line(held_by_name(&rig.pool, &room).await, &mut rig.redis.clone(), first["id"].as_str().unwrap(), &[]).await.unwrap();
        let deleted = rt_ask(&rig, &room, &ann_cookie, line("hello")).await;
        sqlx::query("DELETE FROM groups WHERE name = $1").bind(&server).execute(&rig.pool).await.unwrap();
        sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(vec![ann, bob, old]).execute(&rig.pool).await.unwrap();

        assert_eq!(once, 1, "lines after sending again: {first} {again}");
        assert_eq!(again["id"], first["id"]);
        assert_eq!((first.get("again"), &again["again"]), (None, &serde_json::json!(true)));
        assert_eq!(with_bob, 2, "one key is one person's");
        assert_ne!(other["id"], first["id"]);
        assert_eq!(with_old, 4, "a page with no key says each line");
        assert_eq!(deleted["type"], "ack");
        assert_ne!(deleted["id"], first["id"], "a deleted line can be said again");
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn a_line_is_said_in_the_channel_it_was_written_for_or_nowhere() {
        use serde_json::json;

        let (desk, other) = (Desk::open("rca").await, Desk::open("rcb").await);
        for channel in ["old", "side"] {
            assert_eq!(desk.add(channel, "text").await, 201);
        }
        let (bob, cookie) = talker(&desk.rig.pool, &desk.server, "rcm").await;
        let (eve, eves) = talker(&desk.rig.pool, &desk.server, "rce").await;
        let uid_of = async |server: &str, channel: &str| crate::notify::channel_uid(&desk.rig.pool, (server, channel)).await.unwrap().unwrap();
        let (mine, foreign) = (uid_of(&desk.server, "old").await, uid_of(&other.server, "general").await);
        let line = |text: &str, uid: serde_json::Value, key: Uuid| json!({ "type": "say", "text": text, "uid": uid, "key": key });
        let say = async |channel: &str, line: serde_json::Value| rt_ask(&desk.rig, &desk.room(channel), &cookie, line).await;
        let [first, second, third] = [(); 3].map(|()| Uuid::from_u128(rand::random()));

        let same = say("old", line("first", json!(mine), first)).await;
        assert_eq!(desk.rename("old", "fresh").await, 200);
        let vacant = say("old", line("second", json!(mine), second)).await;
        assert_eq!(desk.rename("side", "old").await, 200);
        sqlx::query("UPDATE channels SET cooldown = 60 WHERE server = $1 AND name = 'old'").bind(&desk.server).execute(&desk.rig.pool).await.unwrap();
        let taken = say("old", line("second", json!(mine), second)).await;
        let foreigner = rt_ask(&desk.rig, &desk.room("old"), &eves, line("second", json!(foreign), second)).await;
        let broken = rt_ask(&desk.rig, &desk.room("old"), &eves, line("second", json!("' OR 1=1"), second)).await;
        let cooled: bool = desk.rig.redis.clone().exists(format!("cdc:{}:{bob}", desk.room("old"))).await.unwrap();
        let nothing = desk.stream("old").await;
        let followed = say("fresh", line("second", json!(mine), second)).await;
        let lost_answer = say("old", line("first", json!(mine), first)).await;
        let found = say("fresh", line("first", json!(mine), first)).await;
        let old_page = rt_ask(&desk.rig, &desk.room("old"), &eves, json!({ "type": "say", "text": "third", "key": third })).await;
        let kept = (desk.stream("fresh").await, desk.stream("old").await);
        other.close().await;
        desk.close_with(&[bob, eve]).await;

        assert_eq!((&same["type"], &vacant["type"], &vacant["code"]), (&json!("ack"), &json!("nack"), &json!("channel_changed")), "{same} {vacant}");
        for refused in [&taken, &foreigner, &broken, &lost_answer] {
            assert_eq!(*refused, json!({ "type": "nack", "rid": "r", "error": "that channel has changed", "code": "channel_changed" }));
        }
        assert_eq!((cooled, nothing), (false, vec![]), "a refused line costs nothing and is nowhere");
        assert_eq!((&followed["type"], followed.get("again")), (&json!("ack"), None), "{followed}");
        assert_eq!((&found["id"], &found["again"]), (&same["id"], &json!(true)), "the line whose answer was lost is not said twice");
        assert_eq!(old_page["type"], "ack", "{old_page}");
        assert_eq!(kept, (vec!["first".to_owned(), "second".to_owned()], vec!["third".to_owned()]));
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn chat_lines_carry_the_account_they_were_written_as() {
        use serde_json::json;

        let rig = rig().await;
        let (room, server) = talk_room(&rig.pool, "wa").await;
        let (ann, ann_cookie) = talker(&rig.pool, &server, "waann").await;
        let (bob, bob_cookie) = talker(&rig.pool, &server, "wabob").await;
        let name_of = |id: Uuid| sqlx::query_scalar::<_, String>("SELECT name FROM users WHERE id = $1").bind(id).fetch_one(&rig.pool);
        let (ann_name, bob_name) = (name_of(ann).await.unwrap(), name_of(bob).await.unwrap());
        let key = Uuid::from_u128(rand::random()).to_string();
        let line = |text: &str, written: &str| json!({ "type": "say", "text": text, "key": key, "as": written });

        let other = rt_ask(&rig, &room, &bob_cookie, line("from ann", &ann_name)).await;
        let nobody = rt_ask(&rig, &room, &bob_cookie, line("from nobody", "")).await;
        let own = rt_ask(&rig, &room, &ann_cookie, line("from ann", &ann_name.to_uppercase())).await;
        let old_page = rt_ask(&rig, &room, &bob_cookie, json!({ "type": "say", "text": "old page" })).await;
        let react = |written: &str| json!({ "type": "react", "id": own["id"], "emoji": "🔥", "on": true, "as": written });
        let other_react = rt_ask(&rig, &room, &bob_cookie, react(&ann_name)).await;
        let own_react = rt_ask(&rig, &room, &bob_cookie, react(&bob_name)).await;

        let renamed = format!("{ann_name}2");
        sqlx::query("UPDATE users SET name = $2, renamed_at = now() WHERE id = $1").bind(ann).bind(&renamed).execute(&rig.pool).await.unwrap();
        sqlx::query("INSERT INTO held_names (name, user_id, until) VALUES ($1, $2, now() + interval '30 days')").bind(&ann_name).bind(ann).execute(&rig.pool).await.unwrap();
        let before_rename = rt_ask(&rig, &room, &ann_cookie, json!({ "type": "say", "text": "old name", "as": ann_name })).await;
        let after_rename = rt_ask(&rig, &room, &ann_cookie, json!({ "type": "say", "text": "new name", "as": renamed })).await;
        let not_theirs = rt_ask(&rig, &room, &bob_cookie, json!({ "type": "say", "text": "held name", "as": ann_name })).await;

        let kept: redis::streams::StreamRangeReply = rig.redis.clone().xrange_all(room_key(&room)).await.unwrap();
        let said: Vec<(String, String)> = kept.ids.iter().map(|e| (e.get("from").unwrap_or_default(), e.get("text").unwrap_or_default())).collect();
        let _: () = rig.redis.clone().del(room_key(&room)).await.unwrap();
        sqlx::query("DELETE FROM groups WHERE name = $1").bind(&server).execute(&rig.pool).await.unwrap();
        sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(vec![ann, bob]).execute(&rig.pool).await.unwrap();

        for refused in [&other, &nobody, &other_react, &not_theirs] {
            assert_eq!((&refused["type"], &refused["error"], &refused["code"]), (&json!("nack"), &json!("who you post as changed"), &json!("post_as_changed")), "{refused}");
        }
        for taken in [&own, &old_page, &own_react, &before_rename, &after_rename] {
            assert_eq!(taken["type"], "ack", "{taken}");
        }
        assert_eq!(
            said,
            [(&ann_name, "from ann"), (&bob_name, "old page"), (&renamed, "old name"), (&renamed, "new name")].map(|(from, text)| (from.clone(), text.to_owned()))
        );
    }

    #[tokio::test]
    #[ignore]
    async fn lines_sent_at_once_spend_one_cooldown() {
        let redis = crate::connect_redis(&std::env::var("REDIS_URL").unwrap_or_else(|_| "redis://127.0.0.1:6379/15".into())).await;
        let run = format!("{}-{}", std::process::id(), crate::presence::now_ms());
        let role = (format!("cd:t:{run}"), 60_000, COOLDOWN);
        let channel = (format!("cdc:t/c:{run}"), 30_000, CHANNEL_COOLDOWN);
        let both: Cooldowns = vec![role.clone(), channel.clone()];
        let tries = futures_util::future::join_all((0..20).map(|_| spend_cooldowns(&redis, "t/c", &both))).await;
        assert_eq!(tries.iter().filter(|t| t.is_ok()).count(), 1);
        for refused in tries.into_iter().filter_map(Result::err) {
            assert!(matches!(refused, Refused::Wait(COOLDOWN, ms) if ms > 30_000 && ms <= 60_000));
        }
        let mut r = redis.clone();
        let _: () = r.del(&role.0).await.unwrap();
        assert!(matches!(spend_cooldowns(&redis, "t/c", &both).await, Err(Refused::Wait(CHANNEL_COOLDOWN, _))));
        let spent: bool = r.exists(&role.0).await.unwrap();
        assert!(!spent, "a refused line spends nothing");
        let _: () = r.del(&channel.0).await.unwrap();
    }

    #[tokio::test]
    #[ignore]
    async fn a_shorter_cooldown_cuts_the_wait() {
        let redis = crate::connect_redis(&std::env::var("REDIS_URL").unwrap_or_else(|_| "redis://127.0.0.1:6379/15".into())).await;
        let run = Uuid::from_u128(rand::random());
        let role_key = format!("cd:t:{run}");
        let channel_key = format!("cdc:t/c:{run}");
        let set = |role: i64, channel: i64| -> Cooldowns { vec![(role_key.clone(), role, COOLDOWN), (channel_key.clone(), channel, CHANNEL_COOLDOWN)] };
        let mut r = redis.clone();
        spend_cooldowns(&redis, "t/c", &set(600_000, 500_000)).await.ok().unwrap();

        let both = spend_cooldowns(&redis, "t/c", &set(600_000, 5_000)).await;
        let channel_left: i64 = r.pttl(&channel_key).await.unwrap();
        let role_left: i64 = r.pttl(&role_key).await.unwrap();
        let shorter = spend_cooldowns(&redis, "t/c", &set(4_000, 5_000)).await;
        let role_cut: i64 = r.pttl(&role_key).await.unwrap();
        let longer = spend_cooldowns(&redis, "t/c", &set(600_000, 600_000)).await;
        let _: () = r.del(&[&role_key, &channel_key]).await.unwrap();

        assert!(matches!(both, Err(Refused::Wait(COOLDOWN, ms)) if ms > 500_000 && ms <= 600_000), "the role's wait is as it was");
        assert!(channel_left > 0 && channel_left <= 5_000, "channel: {channel_left} ms left of 5000");
        assert!(role_left > 500_000 && role_left <= 600_000, "role: {role_left} ms left of 600000");
        assert!(matches!(shorter, Err(Refused::Wait(_, ms)) if ms <= 5_000));
        assert!(role_cut > 0 && role_cut <= 4_000, "role: {role_cut} ms left of 4000");
        assert!(matches!(longer, Err(Refused::Wait(_, ms)) if ms <= 5_000), "a longer setting starts with the next line");
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn a_line_waits_no_longer_than_the_cooldown_set_now() {
        use serde_json::json;

        let rig = rig().await;
        let (room, server) = talk_room(&rig.pool, "sc").await;
        let (ann, ann_cookie) = talker(&rig.pool, &server, "scann").await;
        let (bob, bob_cookie) = talker(&rig.pool, &server, "scbob").await;
        let (cat, cat_cookie) = talker(&rig.pool, &server, "sccat").await;
        let role: Uuid = sqlx::query_scalar("INSERT INTO roles (group_name, name, color, perms, cooldown) VALUES ($1, 'slow', '#5865f2', 0, 600) RETURNING id")
            .bind(&server)
            .fetch_one(&rig.pool)
            .await
            .unwrap();
        sqlx::query("INSERT INTO role_members (role_id, user_id) VALUES ($1, $2)").bind(role).bind(ann).execute(&rig.pool).await.unwrap();
        let channel_set = |secs: i32| sqlx::query("UPDATE channels SET cooldown = $2 WHERE server = $1").bind(&server).bind(secs).execute(&rig.pool);
        let role_set = |secs: i32| sqlx::query("UPDATE roles SET cooldown = $2 WHERE id = $1").bind(role).bind(secs).execute(&rig.pool);
        let say = |cookie: &str, text: &str| {
            let (cookie, line) = (cookie.to_owned(), json!({ "type": "say", "text": text }));
            let (rig, room) = (&rig, &room);
            async move { rt_ask(rig, room, &cookie, line).await }
        };

        let by_role = say(&ann_cookie, "first").await;
        let role_long = say(&ann_cookie, "second").await;
        role_set(5).await.unwrap();
        let role_short = say(&ann_cookie, "third").await;
        channel_set(600).await.unwrap();
        let by_channel = say(&bob_cookie, "first").await;
        let before_off = say(&cat_cookie, "first").await;
        let channel_long = say(&bob_cookie, "second").await;
        channel_set(5).await.unwrap();
        let channel_short = say(&bob_cookie, "third").await;
        channel_set(0).await.unwrap();
        let channel_off = say(&cat_cookie, "second").await;

        let _: () = rig.redis.clone().del(&[room_key(&room), format!("cd:{server}:{ann}"), format!("cdc:{room}:{bob}"), format!("cdc:{room}:{cat}")]).await.unwrap();
        sqlx::query("DELETE FROM groups WHERE name = $1").bind(&server).execute(&rig.pool).await.unwrap();
        sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(vec![ann, bob, cat]).execute(&rig.pool).await.unwrap();

        for taken in [&by_role, &by_channel, &before_off, &channel_off] {
            assert_eq!(taken["type"], "ack", "{taken}");
        }
        for (words, long, short) in [(COOLDOWN, &role_long, &role_short), (CHANNEL_COOLDOWN, &channel_long, &channel_short)] {
            assert_eq!((&long["type"], &long["error"]), (&json!("nack"), &json!(words)), "{long}");
            assert_eq!((&short["type"], &short["error"]), (&json!("nack"), &json!(words)), "{short}");
            assert!(long["wait"].as_u64().unwrap() > 500_000, "{long}");
            assert!(short["wait"].as_u64().unwrap() <= 5_000, "set to 5 s: {short}");
        }
    }

    mod files_of_a_deleted_line {
        use super::*;
        use crate::media::Kind::{self, Audio as Voice, Image, Video as Clip};
        use crate::s3::tests::Bucket;
        use serde_json::json;

        static ONE_SWEEP_AT_A_TIME: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

        struct Shelf {
            desk: Desk,
            state: crate::AppState,
            site: String,
            bucket: Bucket,
            member: (Uuid, String),
            stranger: (Uuid, String),
            admin: (Uuid, String),
        }

        fn key(kind: Kind, id: Uuid) -> String {
            match kind {
                Clip => crate::chat_videos::key_of(id, "video/mp4"),
                Voice => crate::chat_audio::key_of(id, "audio/webm"),
                _ => crate::chat_images::key_of(id, "image/webp"),
            }
        }

        impl Shelf {
            async fn open(tag: &str) -> Shelf {
                Shelf::with(tag, true).await
            }

            async fn with(tag: &str, persist: bool) -> Shelf {
                crate::auth::tests::test_db().await.close().await;
                let desk = Desk::on(rig_on(as_deployed().await, persist).await, tag).await;
                let pool = &desk.rig.pool;
                let member = talker(pool, &desk.server, &format!("{tag}m")).await;
                let away = format!("{tag}away{}", rand::random::<u16>());
                sqlx::query("INSERT INTO groups (name, badge, color) VALUES ($1, 'AW', '#5865f2')").bind(&away).execute(pool).await.unwrap();
                let stranger = talker(pool, &away, &format!("{tag}s")).await;
                let admin = talker(pool, &away, &format!("{tag}a")).await;
                let (bucket, store) = Bucket::open().await;
                let mut state = crate::test_state(pool.clone(), crate::shield::Config::from_vars(|_| None)).await;
                state.s3 = store;
                state.admins = vec![crate::auth::Account { id: admin.0, name: "admin".into() }];
                let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
                let site = format!("http://{}", listener.local_addr().unwrap());
                let served = state.clone();
                tokio::spawn(async move { axum::serve(listener, crate::router(served)).await.unwrap() });
                Shelf { desk, state, site, bucket, member, stranger, admin }
            }

            fn pool(&self) -> &PgPool {
                &self.desk.rig.pool
            }

            async fn image(&self) -> Uuid {
                let id = self.desk.picture().await;
                self.bucket.put(key(Image, id));
                id
            }

            async fn clip(&self) -> (Uuid, Uuid) {
                let poster = self.image().await;
                let id: Uuid = sqlx::query_scalar("INSERT INTO chat_videos (id, mime, bytes, duration_ms, poster, created_by) VALUES (gen_random_uuid(), 'video/mp4', 1, 1000, $1, $2) RETURNING id")
                    .bind(poster)
                    .bind(self.desk.user)
                    .fetch_one(self.pool())
                    .await
                    .unwrap();
                self.bucket.put(key(Clip, id));
                (id, poster)
            }

            async fn voice(&self) -> Uuid {
                let id: Uuid = sqlx::query_scalar("INSERT INTO chat_audio (id, mime, bytes, duration_ms, created_by) VALUES (gen_random_uuid(), 'audio/webm', 1, 1000, $1) RETURNING id")
                    .bind(self.desk.user)
                    .fetch_one(self.pool())
                    .await
                    .unwrap();
                self.bucket.put(key(Voice, id));
                id
            }

            async fn tell(&self, channel: &str, mut what: serde_json::Value) -> serde_json::Value {
                what["type"] = json!("say");
                if what["text"].is_null() {
                    what["text"] = json!("");
                }
                loop {
                    let said = rt_ask(&self.desk.rig, &self.desk.room(channel), &self.desk.cookie, what.clone()).await;
                    if said["error"] != SLOW_DOWN {
                        return said;
                    }
                    tokio::time::sleep(Duration::from_millis(said["wait"].as_u64().unwrap())).await;
                }
            }

            async fn say(&self, channel: &str, what: serde_json::Value) -> String {
                let said = self.tell(channel, what).await;
                assert_eq!(said["type"], "ack", "{said}");
                said["id"].as_str().unwrap().to_owned()
            }

            async fn saved(&self, channel: &str, what: serde_json::Value) -> String {
                let id = self.say(channel, what).await;
                self.desk.until_saved(&id).await;
                id
            }

            async fn deletes(&self, cookie: &str, channel: &str, line: &str) -> u16 {
                let at = format!("{}/api/groups/{}/channels/{channel}/messages/{line}", self.site, self.desk.server);
                reqwest::Client::new().delete(at).header("cookie", cookie).send().await.unwrap().status().as_u16()
            }

            async fn delete(&self, channel: &str, line: &str) {
                assert_eq!(self.deletes(&self.desk.cookie, channel, line).await, 204);
            }

            async fn asked(&self, kind: Kind, id: Uuid) -> [u16; 5] {
                let route = match kind {
                    Clip => "chat-videos",
                    Voice => "chat-audio",
                    _ => "chat-images",
                };
                let mut out = [0; 5];
                for (n, cookie) in [&self.desk.cookie, &self.member.1, &self.stranger.1, &self.admin.1, &String::new()].into_iter().enumerate() {
                    out[n] = reqwest::Client::new().get(format!("{}/api/{route}/{id}", self.site)).header("cookie", cookie).send().await.unwrap().status().as_u16();
                }
                out
            }

            async fn row(&self, kind: Kind, id: Uuid) -> bool {
                sqlx::query_scalar(&format!("SELECT EXISTS (SELECT 1 FROM {} WHERE id = $1 AND posted_at IS NOT NULL)", kind.table())).bind(id).fetch_one(self.pool()).await.unwrap()
            }

            async fn no_row(&self, kind: Kind, id: Uuid) -> bool {
                sqlx::query_scalar(&format!("SELECT NOT EXISTS (SELECT 1 FROM {} WHERE id = $1)", kind.table())).bind(id).fetch_one(self.pool()).await.unwrap()
            }

            async fn kept(&self, what: &str, files: &[(Kind, Uuid)]) {
                for (kind, id) in files {
                    assert!(self.row(*kind, *id).await && self.bucket.holds(*id), "{what}: {kind:?} is lost");
                    assert_eq!(self.asked(*kind, *id).await[0], 200, "{what}: {kind:?} to its uploader");
                }
            }

            async fn gone(&self, what: &str, files: &[(Kind, Uuid)]) {
                for (kind, id) in files {
                    assert!(self.no_row(*kind, *id).await, "{what}: the row of {kind:?} is left");
                    assert!(!self.bucket.holds(*id), "{what}: the file of {kind:?} is left");
                    assert_eq!(self.asked(*kind, *id).await, [404; 5], "{what}: {kind:?} is answered");
                }
            }

            async fn run(&self, sql: &str, id: Uuid) {
                sqlx::query(sql).bind(id).bind(&self.desk.server).execute(self.pool()).await.unwrap();
            }

            async fn let_go(&self, files: &[(Kind, Uuid)]) {
                crate::let_go::files_now(&self.state, files).await;
            }

            async fn sweep(&self, files: &[(Kind, Uuid)]) {
                let store = &self.state.s3;
                let mine = |key: String| async move {
                    if files.iter().any(|(_, id)| key.contains(&id.to_string())) {
                        crate::s3::delete(store, &key).await
                    } else {
                        Err("not this test's".to_owned())
                    }
                };
                sqlx::query("UPDATE files_to_let_go SET asked_at = 'epoch' WHERE file = ANY($1)").bind(files.iter().map(|(_, id)| *id).collect::<Vec<_>>()).execute(self.pool()).await.unwrap();
                if let Err(e) = crate::let_go::ask_again(self.pool(), &self.state.redis, mine).await {
                    println!("the sweep could not say: {}", e.why());
                }
                crate::chat_media_sweep::sweep_once(self.pool(), crate::chat_media_sweep::UNPOSTED_SECS, mine).await.unwrap();
            }

            async fn waiting(&self, files: &[(Kind, Uuid)]) -> usize {
                let ids: Vec<Uuid> = files.iter().map(|(_, id)| *id).collect();
                sqlx::query_scalar::<_, i64>("SELECT count(*) FROM files_to_let_go WHERE file = ANY($1)").bind(ids).fetch_one(self.pool()).await.unwrap() as usize
            }

            async fn delete_unchecked(&self, line: &str, image: Uuid, files: &[(Kind, Uuid)]) {
                let held = Lock::on(&format!("chat_images WHERE id = '{image}' FOR KEY SHARE")).await;
                self.delete("general", line).await;
                held.let_go().await;
                assert!(self.desk.stream("general").await.is_empty(), "the message is gone");
                self.kept("nobody could say", files).await;
            }

            async fn done(self) {
                let users = vec![self.desk.user, self.member.0, self.stranger.0, self.admin.0];
                for table in ["chat_videos", "chat_audio", "chat_images"] {
                    sqlx::query(&format!("DELETE FROM {table} WHERE created_by = ANY($1)")).bind(&users).execute(self.pool()).await.unwrap();
                }
                sqlx::query("DELETE FROM chat_lines WHERE starts_with(channel, $1 || '/')").bind(&self.desk.server).execute(self.pool()).await.unwrap();
                sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(&users).execute(self.pool()).await.unwrap();
                sqlx::query("DELETE FROM groups WHERE name = $1").bind(&self.desk.server).execute(self.pool()).await.unwrap();
            }
        }

        #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
        #[ignore]
        async fn each_kind_goes_with_its_line_and_older_ones_are_left_alone() {
            let s = Shelf::open("fgo").await;
            let (one, two, card, hidden, older) = (s.image().await, s.image().await, s.image().await, s.image().await, s.image().await);
            let ((clip, poster), voice) = (s.clip().await, s.voice().await);
            s.bucket.put(crate::chat_images::thumb_key(one, 160));
            let place = crate::media::Place::group(&s.desk.key("general").await, &s.desk.server);
            for id in [card, hidden, older] {
                crate::media::mark_posted(s.pool(), Image, &[&id.to_string()], &place).await.unwrap();
            }
            s.run("UPDATE chat_images SET posted_channel = posted_channel || '~' || gen_random_uuid() WHERE id = $1 AND $2 <> ''", older).await;
            s.run("INSERT INTO uploads (key, kind, sha256, bytes, mime, status) VALUES ($1::text, $2, '', 1, 'image/webp', 'accepted')", one).await;

            let line = s.saved("general", json!({ "images": [one, two], "video": clip })).await;
            let spoken = s.saved("general", json!({ "audio": voice })).await;
            let files = [(Image, one), (Image, two), (Clip, clip), (Image, poster), (Image, card)];
            for (line, picture) in [(&line, card), (&spoken, hidden)] {
                sqlx::query("INSERT INTO chat_embeds (channel, line_id, embed) VALUES ($1, $2, $3)")
                    .bind(s.desk.key("general").await)
                    .bind(line)
                    .bind(json!({ "url": "https://example.com/", "image": { "id": picture, "width": 1, "height": 1 } }))
                    .execute(s.pool())
                    .await
                    .unwrap();
            }
            assert_eq!(s.desk.ask(reqwest::Method::POST, &format!("channels/general/messages/{spoken}/embed/hide"), json!({})).await, 204);
            s.kept("before", &files).await;
            assert_eq!(s.asked(Voice, voice).await, [200; 5]);

            assert_eq!(s.deletes(&s.member.1, "general", &line).await, 403);
            s.kept("a member may not delete it", &files).await;
            s.delete("general", &line).await;
            s.gone("by its writer", &files).await;
            s.kept("another line", &[(Voice, voice)]).await;

            s.run("UPDATE memberships SET owner = (user_id = $1) WHERE group_name = $2", s.member.0).await;
            assert_eq!(s.deletes(&s.member.1, "general", &spoken).await, 204);
            s.gone("by who runs the group", &[(Voice, voice)]).await;
            s.kept("a card that was hidden, a line deleted before", &[(Image, hidden), (Image, older)]).await;

            let removed: i64 = sqlx::query_scalar("SELECT count(*) FROM media_removed WHERE id = ANY($1)").bind(files.map(|(_, id)| id).to_vec()).fetch_one(s.pool()).await.unwrap();
            let noted: i64 = sqlx::query_scalar("SELECT count(*) FROM uploads WHERE key = $1").bind(one.to_string()).fetch_one(s.pool()).await.unwrap();
            assert_eq!((removed, noted), (0, 1), "no takedown is made up, the upload's record stays");
            s.run("DELETE FROM uploads WHERE key = $1::text AND $2 <> ''", one).await;
            s.done().await;
        }

        #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
        #[ignore]
        async fn a_file_on_two_lines_goes_with_the_last_one_wherever_the_other_is() {
            let s = Shelf::open("ftw").await;
            for channel in ["same", "hidden", "old"] {
                assert_eq!(s.desk.add(channel, "text").await, 201);
            }
            for (other, now) in [("general", "general"), ("same", "same"), ("hidden", "hidden"), ("old", "new")] {
                let (image, (clip, poster), voice) = (s.image().await, s.clip().await, s.voice().await);
                let files = [(Image, image), (Clip, clip), (Image, poster), (Voice, voice)];
                let what = json!({ "images": [image], "video": clip, "audio": voice });
                let first = s.saved("general", what.clone()).await;
                let second = s.saved(other, what).await;
                if other == "hidden" {
                    s.run("UPDATE channels SET hidden = true WHERE name = 'hidden' AND server = $2 AND $1::uuid IS NOT NULL", image).await;
                }
                if other != now {
                    assert_eq!(s.desk.rename(other, now).await, 200);
                }
                s.delete("general", &first).await;
                s.kept(now, &files).await;
                s.delete(now, &second).await;
                s.gone(now, &files).await;
            }
            let (clip, poster) = s.clip().await;
            let with_clip = s.saved("general", json!({ "video": clip })).await;
            let as_picture = s.saved("general", json!({ "images": [poster] })).await;
            s.delete("general", &as_picture).await;
            s.kept("a poster is its video's", &[(Clip, clip), (Image, poster)]).await;
            s.delete("general", &with_clip).await;
            s.gone("the video and its poster", &[(Clip, clip), (Image, poster)]).await;
            s.done().await;
        }

        #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
        #[ignore]
        async fn a_line_only_redis_has_keeps_its_files() {
            let s = Shelf::with("frd", false).await;
            assert_eq!(s.desk.add("other", "text").await, 201);
            let (image, (clip, poster), voice) = (s.image().await, s.clip().await, s.voice().await);
            let files = [(Image, image), (Clip, clip), (Image, poster), (Voice, voice)];
            let what = json!({ "images": [image], "video": clip, "audio": voice });
            let first = s.say("general", what.clone()).await;
            let second = s.say("other", what).await;
            assert!(s.desk.rows(&second).await.is_empty());
            s.delete("general", &first).await;
            s.kept("redis has the other line", &files).await;
            assert_eq!(s.desk.rename("other", "moved").await, 200);
            s.let_go(&files).await;
            s.kept("under the channel's new name", &files).await;
            s.delete("moved", &second).await;
            s.gone("the last line", &files).await;

            let shown = s.image().await;
            let line = s.say("general", json!({ "images": [shown] })).await;
            let preview = format!("slot:beta:media:rooms:{shown}");
            let _: () = s.desk.rig.redis.clone().sadd(&preview, "x").await.unwrap();
            s.delete("general", &line).await;
            s.kept("a preview shows it", &[(Image, shown)]).await;
            let _: () = s.desk.rig.redis.clone().del(&preview).await.unwrap();
            s.done().await;
        }

        #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
        #[ignore]
        async fn whatever_else_names_a_file_keeps_it() {
            let s = Shelf::open("fel").await;
            let one = |n: u8| format!("{}{}{n}", s.desk.server, rand::random::<u16>());
            let friend = s.member.0;
            let pairs: [(&str, &str, &str); 18] = [
                ("a pin", "INSERT INTO channel_pins (server, channel, message_id, line) VALUES ($2, 'general', '1-0', jsonb_build_object('images', jsonb_build_array($1::text)))", "DELETE FROM channel_pins WHERE server = $2 AND line::text LIKE '%' || $1::text || '%'"),
                ("a link card", "INSERT INTO chat_embeds (channel, line_id, embed) VALUES ($2, $1::text, jsonb_build_object('image', jsonb_build_object('id', $1::text)))", "DELETE FROM chat_embeds WHERE channel = $2 AND line_id = $1::text"),
                ("a private message", "INSERT INTO dms (from_id, to_id, text, image) SELECT m.user_id, '{friend}', '', 'x,' || $1::text FROM memberships m WHERE m.group_name = $2 AND m.owner", "DELETE FROM dms WHERE image LIKE '%' || $1::text AND $2 <> ''"),
                ("a private message's link card", "INSERT INTO dms (from_id, to_id, text, embed) SELECT m.user_id, '{friend}', '', jsonb_build_object('image', jsonb_build_object('id', $1::text)) FROM memberships m WHERE m.group_name = $2 AND m.owner", "DELETE FROM dms WHERE embed::text LIKE '%' || $1::text || '%' AND $2 <> ''"),
                ("words with its address", "INSERT INTO chat_lines (channel, id, at, seq, speaker, text, verified) VALUES ($2 || '/x', $1::text, now(), 0, 'x', 'see /api/chat-images/' || upper($1::text), true)", "DELETE FROM chat_lines WHERE channel = $2 || '/x' AND id = $1::text"),
                ("words with its short address", "INSERT INTO chat_lines (channel, id, at, seq, speaker, text, verified) VALUES ($2 || '/x', $1::text, now(), 0, 'x', 'see /api/chat-images/' || replace($1::text, '-', ''), true)", "DELETE FROM chat_lines WHERE channel = $2 || '/x' AND id = $1::text"),
                ("an about page", "UPDATE users SET about_published = jsonb_build_object('src', '/api/chat-images/' || $1::text) WHERE id = '{friend}' AND $2 <> ''", "UPDATE users SET about_published = NULL WHERE id = '{friend}' AND $2 <> '' AND $1::uuid IS NOT NULL"),
                ("an about page not published", "UPDATE users SET about_draft = jsonb_build_object('src', '/api/chat-images/' || $1::text) WHERE id = '{friend}' AND $2 <> ''", "UPDATE users SET about_draft = NULL WHERE id = '{friend}' AND $2 <> '' AND $1::uuid IS NOT NULL"),
                ("a saved about page", "UPDATE users SET about_presets = jsonb_build_object('src', '/api/chat-images/' || $1::text) WHERE id = '{friend}' AND $2 <> ''", "UPDATE users SET about_presets = NULL WHERE id = '{friend}' AND $2 <> '' AND $1::uuid IS NOT NULL"),
                ("a group's about", "UPDATE groups SET about = $1::text WHERE name = $2", "UPDATE groups SET about = '' WHERE name = $2 AND $1::uuid IS NOT NULL"),
                ("a channel's about", "UPDATE channels SET about = $1::text WHERE server = $2", "UPDATE channels SET about = '' WHERE server = $2 AND $1::uuid IS NOT NULL"),
                ("a note to a group", "INSERT INTO group_join_requests (group_name, user_id, note) SELECT $2, id, $1::text FROM users WHERE id = '{friend}'", "DELETE FROM group_join_requests WHERE group_name = $2 AND note = $1::text"),
                ("a board post", "UPDATE board_posts SET image_id = $1 WHERE body = $2", "UPDATE board_posts SET image_id = NULL WHERE body = $2 AND $1::uuid IS NOT NULL"),
                ("a board post with more pictures", "INSERT INTO board_post_images (post_id, image_id, position) SELECT id, $1, 1 FROM board_posts WHERE body = $2", "DELETE FROM board_post_images WHERE image_id = $1 AND $2 <> ''"),
                ("a board post's words", "UPDATE board_posts SET body = $2 || ' /api/chat-images/' || $1::text WHERE body = $2", "UPDATE board_posts SET body = $2 WHERE body = $2 || ' /api/chat-images/' || $1::text"),
                ("a thread's picture", "UPDATE board_threads SET thumb_image_id = $1 WHERE subject = $2", "UPDATE board_threads SET thumb_image_id = NULL WHERE subject = $2 AND $1::uuid IS NOT NULL"),
                ("a board file's picture", "INSERT INTO board_post_files (kind, mime, name, bytes, s3_key, poster, post_id) SELECT 'pdf', 'application/pdf', 'a.pdf', 1, 'k', $1, id FROM board_posts WHERE body = $2", "DELETE FROM board_post_files WHERE poster = $1 AND $2 <> ''"),
                ("site news", "INSERT INTO site_news (slug, title, body, actor) VALUES ($1::text, 't', '/api/chat-images/' || $1::text, $2)", "DELETE FROM site_news WHERE slug = $1::text AND $2 <> ''"),
            ];
            let slug: String = one(0).chars().filter(char::is_ascii_alphanumeric).collect();
            let board: Uuid = sqlx::query_scalar("INSERT INTO boards (slug, name, hue, slot_cap, bump_limit, post_max, position) VALUES ($1, $1, 1, 10, 10, 100, 993) RETURNING id").bind(slug).fetch_one(s.pool()).await.unwrap();
            let thread: Uuid = sqlx::query_scalar("INSERT INTO board_threads (board_id, slug, subject, poster_hash, bump_limit, auto_archive) VALUES ($1, 'kept', $2, '\x01', 10, true) RETURNING id").bind(board).bind(&s.desk.server).fetch_one(s.pool()).await.unwrap();
            sqlx::query("INSERT INTO board_anons (thread_id, poster_hash, anon) VALUES ($1, '\x01', 'a1')").bind(thread).execute(s.pool()).await.unwrap();
            sqlx::query("INSERT INTO board_posts (thread_id, poster_hash, anon, body) VALUES ($1, '\x01', 'a1', $2)").bind(thread).bind(&s.desk.server).execute(s.pool()).await.unwrap();

            for (n, (what, put, take)) in pairs.into_iter().enumerate() {
                let channel = format!("part{}", n / 3);
                if n % 3 == 0 {
                    assert_eq!(s.desk.add(&channel, "text").await, 201);
                }
                let image = s.image().await;
                let line = s.saved(&channel, json!({ "images": [image] })).await;
                s.run(&put.replace("{friend}", &friend.to_string()), image).await;
                s.delete(&channel, &line).await;
                s.kept(what, &[(Image, image)]).await;
                s.run(&take.replace("{friend}", &friend.to_string()), image).await;
                s.let_go(&[(Image, image)]).await;
                s.gone(what, &[(Image, image)]).await;
            }

            let voice = s.voice().await;
            let (clip, poster) = s.clip().await;
            let line = s.saved("general", json!({ "audio": voice, "video": clip })).await;
            s.run("UPDATE board_posts SET audio_id = $1 WHERE body = $2", voice).await;
            s.run("INSERT INTO board_post_files (kind, mime, name, bytes, video_id) SELECT 'video', 'video/mp4', $2, 1, $1", clip).await;
            s.delete("general", &line).await;
            let files = [(Voice, voice), (Clip, clip), (Image, poster)];
            s.kept("a board post", &files).await;
            s.run("UPDATE board_posts SET audio_id = NULL WHERE audio_id = $1 AND $2 <> ''", voice).await;
            s.run("DELETE FROM board_post_files WHERE video_id = $1 AND $2 <> ''", clip).await;
            s.let_go(&files).await;
            s.gone("a board post", &files).await;

            for sql in ["DELETE FROM board_posts WHERE thread_id = $1", "DELETE FROM board_anons WHERE thread_id = $1", "DELETE FROM board_threads WHERE id = $1"] {
                sqlx::query(sql).bind(thread).execute(s.pool()).await.unwrap();
            }
            sqlx::query("DELETE FROM boards WHERE id = $1").bind(board).execute(s.pool()).await.unwrap();
            s.done().await;
        }

        #[tokio::test]
        #[ignore]
        async fn every_column_that_points_at_a_file_is_looked_at() {
            let pool = crate::auth::tests::test_db().await;
            let found: Vec<String> = sqlx::query_scalar(
                "SELECT DISTINCT c.conrelid::regclass::text || '.' || a.attname FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY(c.conkey)
                 WHERE c.contype = 'f' AND c.confrelid IN ('chat_images'::regclass, 'chat_videos'::regclass, 'chat_audio'::regclass) ORDER BY 1",
            )
            .fetch_all(&pool)
            .await
            .unwrap();
            assert_eq!(
                found,
                ["board_post_files.poster", "board_post_files.video_id", "board_post_images.image_id", "board_posts.audio_id", "board_posts.image_id", "chat_videos.poster", "site_news_images.image_id"],
                "let_go.rs asks each of these before it deletes a file: add a new one there too"
            );
        }

        #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
        #[ignore]
        async fn a_line_sent_as_its_file_is_deleted_has_its_file_or_is_refused() {
            let s = Shelf::open("frc").await;
            assert_eq!(s.desk.add("other", "text").await, 201);

            let image = s.image().await;
            let first = s.saved("general", json!({ "images": [image] })).await;
            let mut posting = Lock::on(&format!("chat_images WHERE id = '{image}' FOR KEY SHARE")).await;
            let send = async {
                posting.until_waited_for("the delete does not wait for a line being sent").await;
                let (room, uid) = (s.desk.room("other"), s.desk.user.to_string());
                let id = say_in(&s.desk.rig.redis, &room, &[("from", "someone"), ("text", ""), ("v", "1"), ("uid", &uid), ("img", &image.to_string())]).await;
                let mut pipe = redis::pipe();
                crate::let_go::note_room(&mut pipe, &[(Image, image)], s.desk.uid("other").await);
                let _: () = pipe.query_async(&mut s.desk.rig.redis.clone()).await.unwrap();
                posting.let_go().await;
                id
            };
            let ((), second) = tokio::join!(s.delete("general", &first), send);
            s.kept("the line was first", &[(Image, image)]).await;
            s.delete("other", &second).await;
            s.gone("the line was first, then deleted", &[(Image, image)]).await;

            for what in ["images", "video", "audio"] {
                let (id, kind) = match what {
                    "images" => (s.image().await, Image),
                    "video" => (s.clip().await.0, Clip),
                    _ => (s.voice().await, Voice),
                };
                let said = if what == "images" { json!({ "images": [id] }) } else { json!({ what: id }) };
                s.saved("general", said.clone()).await;
                let mut held = Lock::on(&format!("{} WHERE id = '{id}' FOR UPDATE", kind.table())).await;
                sqlx::query(&format!("UPDATE {} SET posted_at = NULL WHERE id = '{id}'", kind.table())).execute(&mut held.hold).await.unwrap();
                let taken = async {
                    held.until_waited_for("the line does not wait for the delete").await;
                    sqlx::query("COMMIT").execute(&mut held.hold).await.unwrap();
                };
                let (answer, ()) = tokio::join!(s.tell("other", said), taken);
                assert_eq!(answer["type"], "nack", "{what}: {answer}");
                assert!(answer["error"].as_str().unwrap().starts_with("no such"), "{what}: {answer}");
            }

            let mut ends = [0, 0];
            for round in 0..12 {
                let channel = format!("race{}", round / 3);
                if round % 3 == 0 {
                    assert_eq!(s.desk.add(&channel, "text").await, 201);
                }
                let (image, (clip, poster), voice) = (s.image().await, s.clip().await, s.voice().await);
                let files = [(Image, image), (Clip, clip), (Image, poster), (Voice, voice)];
                let what = json!({ "images": [image], "video": clip, "audio": voice });
                let first = s.saved("general", what.clone()).await;
                let late = async {
                    tokio::time::sleep(Duration::from_millis(round * 3)).await;
                    s.tell(&channel, what).await
                };
                let ((), said) = tokio::join!(s.delete("general", &first), late);
                if said["type"] == "ack" {
                    ends[0] += 1;
                    s.kept(&format!("round {round}: sent"), &files).await;
                } else {
                    ends[1] += 1;
                    assert_ne!(said["error"], "chat is busy, try again", "round {round}: {said}");
                    s.gone(&format!("round {round}: refused"), &files).await;
                }
            }
            println!("sent {}, refused {}", ends[0], ends[1]);
            s.done().await;
        }

        #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
        #[ignore]
        async fn storage_that_fails_is_tried_again_by_the_sweep() {
            let s = Shelf::open("fst").await;
            let (image, (clip, poster), voice) = (s.image().await, s.clip().await, s.voice().await);
            let files = [(Image, image), (Clip, clip), (Image, poster), (Voice, voice)];
            let what = json!({ "images": [image], "video": clip, "audio": voice });
            let line = s.saved("general", what.clone()).await;
            s.run("UPDATE chat_images SET intended_kind = 'board' WHERE id = $1 AND $2 <> ''", image).await;
            s.bucket.set_down(true);
            s.delete("general", &line).await;
            assert!(s.desk.rows(&line).await.is_empty() && s.desk.stream("general").await.is_empty(), "the message is gone all the same");
            for (kind, id) in files {
                assert!(s.bucket.holds(id) && !s.no_row(kind, id).await && !s.row(kind, id).await, "{kind:?} waits for the sweep");
                assert_eq!(s.asked(kind, id).await, [404; 5], "{kind:?} is closed at once");
            }
            assert_eq!(s.tell("general", what).await["type"], "nack", "it goes on no new line");
            s.bucket.set_down(false);
            let store = &s.state.s3;
            for _ in 0..50 {
                let mine = |key: String| async move {
                    if files.iter().any(|(_, id)| key.contains(&id.to_string())) {
                        crate::s3::delete(store, &key).await
                    } else {
                        Err("not this test's".to_owned())
                    }
                };
                crate::chat_media_sweep::sweep_once(s.pool(), crate::chat_media_sweep::UNPOSTED_SECS, mine).await.unwrap();
                if !files.iter().any(|(_, id)| s.bucket.holds(*id)) {
                    break;
                }
                real_pause(100).await;
            }
            s.gone("after the sweep", &files).await;
            s.done().await;
        }

        #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
        #[ignore]
        async fn files_nobody_could_check_go_with_the_sweep() {
            let _alone = ONE_SWEEP_AT_A_TIME.lock().await;
            let s = Shelf::open("fag").await;
            let (image, (clip, poster), voice) = (s.image().await, s.clip().await, s.voice().await);
            let files = [(Image, image), (Clip, clip), (Image, poster), (Voice, voice)];
            let line = s.saved("general", json!({ "images": [image], "video": clip, "audio": voice })).await;
            s.delete_unchecked(&line, image, &files).await;
            assert_eq!(s.waiting(&files).await, files.len());
            let held = Lock::on(&format!("chat_images WHERE id = '{image}' FOR KEY SHARE")).await;
            s.sweep(&files).await;
            held.let_go().await;
            s.kept("the sweep could not say either", &files).await;
            assert_eq!(s.waiting(&files).await, files.len());
            s.sweep(&files).await;
            s.gone("after the sweep", &files).await;
            assert_eq!(s.waiting(&files).await, 0);
            s.done().await;
        }

        #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
        #[ignore]
        async fn a_private_messages_unchecked_files_go_with_the_sweep_and_name_who_deleted_it() {
            let _alone = ONE_SWEEP_AT_A_TIME.lock().await;
            let s = Shelf::open("fpm").await;
            let (clip, poster) = s.clip().await;
            let files = [(Clip, clip), (Image, poster)];
            for (kind, id) in files {
                crate::media::mark_posted(s.pool(), kind, &[&id.to_string()], &crate::media::Place::dm(s.desk.user, s.member.0)).await.unwrap();
            }
            let line: i64 = sqlx::query_scalar("INSERT INTO dms (from_id, to_id, text, video) SELECT $1, $2, '', $3 || ',' || $4 || ',1000' RETURNING id")
                .bind(s.desk.user)
                .bind(s.member.0)
                .bind(clip.to_string())
                .bind(poster.to_string())
                .fetch_one(s.pool())
                .await
                .unwrap();
            let friend: String = sqlx::query_scalar("SELECT name FROM users WHERE id = $1").bind(s.member.0).fetch_one(s.pool()).await.unwrap();
            let held = Lock::on(&format!("chat_videos WHERE id = '{clip}' FOR KEY SHARE")).await;
            let said = reqwest::Client::new().post(format!("{}/api/dm/{friend}/delete", s.site)).header("cookie", &s.desk.cookie).json(&json!({ "id": line })).send().await.unwrap();
            assert_eq!(said.status().as_u16(), 204);
            held.let_go().await;
            s.kept("nobody could say", &files).await;
            s.sweep(&files).await;
            let by: Vec<Option<Uuid>> = sqlx::query_scalar("SELECT removed_by FROM media_removed WHERE id = ANY($1)").bind(files.map(|(_, id)| id).to_vec()).fetch_all(s.pool()).await.unwrap();
            assert_eq!(by, [Some(s.desk.user); 2]);
            for (kind, id) in files {
                assert!(s.no_row(kind, id).await && !s.bucket.holds(id), "{kind:?} is left");
            }
            assert_eq!(s.waiting(&files).await, 0);
            s.run("DELETE FROM media_removed WHERE id = $1 AND $2 <> ''", clip).await;
            s.run("DELETE FROM media_removed WHERE id = $1 AND $2 <> ''", poster).await;
            s.done().await;
        }

        #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
        #[ignore]
        async fn a_file_named_again_before_the_sweep_is_kept() {
            let _alone = ONE_SWEEP_AT_A_TIME.lock().await;
            for persist in [true, false] {
                let s = Shelf::with("fna", persist).await;
                assert_eq!(s.desk.add("other", "text").await, 201);
                let (image, (clip, poster), voice) = (s.image().await, s.clip().await, s.voice().await);
                let files = [(Image, image), (Clip, clip), (Image, poster), (Voice, voice)];
                let what = json!({ "images": [image], "video": clip, "audio": voice });
                let first = s.say("general", what.clone()).await;
                if persist {
                    s.desk.until_saved(&first).await;
                }
                s.delete_unchecked(&first, image, &files).await;
                let second = s.say("other", what).await;
                if persist {
                    s.desk.until_saved(&second).await;
                }
                s.sweep(&files).await;
                s.kept("another message names them", &files).await;
                assert_eq!(s.waiting(&files).await, 0, "the last message takes them along");
                s.delete("other", &second).await;
                s.gone("with the last message", &files).await;
                s.done().await;
            }
        }

        #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
        #[ignore]
        async fn when_nobody_can_say_the_file_stays_set_aside() {
            let s = Shelf::open("fbz").await;
            let (busy, blind) = (s.image().await, s.image().await);
            let line = s.saved("general", json!({ "images": [busy] })).await;
            let held = Lock::on(&format!("chat_images WHERE id = '{busy}' FOR KEY SHARE")).await;
            s.delete("general", &line).await;
            held.let_go().await;
            assert!(s.desk.rows(&line).await.is_empty());
            s.kept("the database is busy", &[(Image, busy)]).await;
            assert_eq!(s.asked(Image, busy).await[4], 401, "a visitor is out, as before");

            s.saved("general", json!({ "images": [blind] })).await;
            let _: () = s.desk.rig.redis.clone().set(format!("media:rooms:{blind}"), "not a set").await.unwrap();
            s.run("DELETE FROM chat_lines WHERE image = $1::text AND $2 <> ''", blind).await;
            s.let_go(&[(Image, blind)]).await;
            s.kept("redis gives no answer", &[(Image, blind)]).await;

            let taken = s.image().await;
            crate::media::mark_posted(s.pool(), Image, &[&taken.to_string()], &crate::media::Place::group("x/y", "x")).await.unwrap();
            crate::media::remember_removed(s.pool(), Image, taken, Some(s.admin.0)).await.unwrap();
            s.let_go(&[(Image, taken)]).await;
            let by: Option<Uuid> = sqlx::query_scalar("SELECT removed_by FROM media_removed WHERE id = $1").bind(taken).fetch_one(s.pool()).await.unwrap();
            assert_eq!(by, Some(s.admin.0), "a site admin's takedown keeps who and when");
            assert_eq!(s.asked(Image, taken).await[0], 410);
            s.run("DELETE FROM media_removed WHERE id = $1 AND $2 <> ''", taken).await;
            s.done().await;
        }
    }
}
