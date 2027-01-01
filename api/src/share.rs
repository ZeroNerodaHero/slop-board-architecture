use std::collections::HashMap;
use std::future::Future;
use std::io::Cursor;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use axum::extract::{Path, RawQuery, State};
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::response::{Html, IntoResponse, Response};
use axum::routing::get;
use axum::Router;
use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use futures_util::{FutureExt, StreamExt};
use image::codecs::jpeg::JpegEncoder;
use image::codecs::png::{CompressionType, FilterType as PngFilter, PngEncoder};
use image::imageops::FilterType;
use image::{DynamicImage, ImageFormat, ImageReader, Limits, RgbImage, RgbaImage};
use resvg::{tiny_skia, usvg};
use sqlx::PgPool;
use tokio::sync::{Semaphore, SemaphorePermit};

use crate::profile::{self, Profile};
use crate::{valid_name, AppState};

mod about;
mod bury;
mod post;
mod thread;

const GEIST_BOLD: &[u8] = include_bytes!("share/Geist-Bold.ttf");
const GEIST_SEMIBOLD: &[u8] = include_bytes!("share/Geist-SemiBold.ttf");
const GEIST_MEDIUM: &[u8] = include_bytes!("share/Geist-Medium.ttf");
const FACE_MAP: &str = include_str!("share/face-map.txt");
const SITE_ICON: &[u8] = include_bytes!("share/site-icon.png");
const FACE_SIDE: u32 = 128;
const SKIN: [&str; 16] = ["#ffdbba", "#f6c3a0", "#e8aa81", "#cb8e69", "#ad7155", "#966650", "#ffaaaa", "#ff96be", "#d6a0ff", "#aaaaff", "#96cdff", "#96ebd2", "#afe696", "#f0e68c", "#ffbe78", "#d2beb9"];
const HAIR: [&str; 16] = ["#de6148", "#de9a48", "#ded248", "#b3de48", "#7ade48", "#48de4f", "#48de87", "#48debf", "#48c5de", "#488dde", "#4855de", "#7448de", "#ac48de", "#de48d8", "#de48a0", "#de4868"];
const CLOTHES: [&str; 16] = ["#49a5d4", "#4971d4", "#5449d4", "#8949d4", "#bd49d4", "#d449b7", "#d44983", "#d4494f", "#d47749", "#d4ab49", "#c8d449", "#94d449", "#60d449", "#49d466", "#49d49a", "#49d4ce"];
const BG: [&str; 16] = ["#e6abab", "#e6c1ab", "#e6d7ab", "#dfe6ab", "#c9e6ab", "#b3e6ab", "#abe6ba", "#abe6d0", "#abe6e6", "#abd0e6", "#abbae6", "#b3abe6", "#c9abe6", "#dfabe6", "#e6abd7", "#e6abc1"];
const OUTLINE: &str = "#241631";
const WHITE: &str = "#fafafa";
const BOW: &str = "#c8143a";

pub(crate) const SITE: &str = "nodentity";
const SITE_DESCRIPTION: &str = "A less-than-anonymous modern day Mongolian basket weaving forum.";
const GROUP_RENDER: &str = "7";
const SITE_RENDER: &str = "3";
const SITE_STAND: &str = "site";
const SITE_THEME: &str = "#4f8bff";
const SITE_INK: &str = "#0f1115";
const SITE_BAND: &str = "#ff5c8a";
const SITE_BANNER: f32 = 340.0;
const SITE_GIRL: u32 = 221;
const SITE_GIRL_TOPS: [f32; 2] = [90.0, 138.0];
const SITE_GIRL_LAYERS: usize = 3;
const SITE_HATCH: f32 = 16.0;
const SITE_SLUG_SIZE: f32 = 22.0;
const SITE_ICON_X: f32 = 60.0;
const SITE_ICON_Y: f32 = 210.0;
const SITE_ICON_SIDE: f32 = 240.0;
const SITE_ICON_RADIUS: f32 = 28.0;
const SITE_ICON_RIM: f32 = 6.0;
const SITE_NAME_X: f32 = 336.0;
const SITE_NAME_SIZE: f32 = 124.0;
const SITE_TAGLINE_SIZE: f32 = 32.0;
const SITE_STAT_SIZE: f32 = 30.0;
const SITE_STAT_WIDTH: f32 = 420.0;
const SITE_MAX_STRIPES: usize = 12;
const SITE_BOARDS: [(&str, i16); 8] = [("meta", 217), ("random", 28), ("tech", 142), ("games", 270), ("auto", 45), ("anime", 330), ("music", 200), ("soc", 152)];
const BOARD_RENDER: &str = "1";
const BOARD_BANNER: f32 = 360.0;
const BOARD_HATCH: f32 = 22.0;
const BOARD_X: f32 = 40.0;
const BOARD_NAME_Y: f32 = 30.0;
const BOARD_NAME_PAD: f32 = 28.0;
const BOARD_NAME_ROOM: f32 = 960.0;
const BOARD_NAME_MIN: f32 = 64.0;
const BOARD_ABOUT_SIZE: f32 = 40.0;
const BOARD_ABOUT_LINE: f32 = 46.0;
const BOARD_ABOUT_ROOM: f32 = 900.0;
const BOARD_ABOUT_LAST: f32 = 292.0;
const BOARD_STAT_SIZE: f32 = 27.0;
const BOARD_STAT_ROOM: f32 = 1120.0;
const BOARD_STAT_CHAR: f32 = 15.2;
const BOARD_GIRL_OPACITY: f32 = 0.42;
const BOARD_WASH_OPACITY: f32 = 0.18;
const BOARD_TILES: usize = 4;
const BOARD_TILE_Y: f32 = 412.0;
const BOARD_TILE_W: f32 = 265.0;
const BOARD_TILE_STEP: f32 = 285.0;
const BOARD_TILE_H: f32 = 190.0;
const BOARD_THUMB_H: f32 = 104.0;
const BOARD_TILE_FILL: &str = "#1a1e26";
const BOARD_MUTED: &str = "#9aa3b2";
const BOARD_BURY: f32 = 140.0;
const BOARD_TILE_HUES: [i16; 3] = [0, 40, 300];
const LIVE_FOR: Duration = Duration::from_secs(15 * 60);
const LIVE_RETRY: Duration = Duration::from_secs(60);
const LIVE_WAIT: Duration = Duration::from_secs(2);
const CARD_BANNER: f32 = 340.0;
const CARD_SEAM: f32 = 3.0;
const CARD_INSET: f32 = 56.0;
const CARD_ICON: f32 = 260.0;
const CARD_ICON_TOP: f32 = 210.0;
const CARD_ICON_BORDER: f32 = 12.0;
const CARD_ICON_RADIUS: f32 = 36.0;
const CARD_TEXT_X: f32 = 348.0;
const CARD_ROW_TOP: f32 = 362.0;
const CARD_ROW_HEIGHT: f32 = 96.0;
const CARD_ROW_GAP: f32 = 28.0;
const CARD_NAME_SIZE: f32 = 80.0;
const CARD_MEMBERS_SIZE: f32 = 40.0;
const CARD_PERSON: f32 = 42.0;
const CARD_PERSON_GAP: f32 = 10.0;
const CARD_ABOUT_TOP: f32 = 500.0;
const CARD_ABOUT_SIZE: f32 = 42.0;
const CARD_ABOUT_LINE: f32 = 1.3;
const CARD_META_OPACITY: f32 = 0.75;
const PERSON_PATH: &str = "M4 22C4 17.5817 7.58172 14 12 14C16.4183 14 20 17.5817 20 22H18C18 18.6863 15.3137 16 12 16C8.68629 16 6 18.6863 6 22H4ZM12 13C8.685 13 6 10.315 6 7C6 3.685 8.685 1 12 1C15.315 1 18 3.685 18 7C18 10.315 15.315 13 12 13ZM12 11C14.21 11 16 9.21 16 7C16 4.79 14.21 3 12 3C9.79 3 8 4.79 8 7C8 9.21 9.79 11 12 11Z";
const ABOUT_RENDER: &str = "1";
const PAGE_RENDER: &str = "1";
const ABOUT_FILL: [u8; 3] = [0x0f, 0x11, 0x15];
const ABOUT_PFP: f32 = 280.0;
const ABOUT_PFP_BORDER: f32 = 6.0;
const ABOUT_PFP_Y: f32 = 280.0;
const ABOUT_NAME_SIZE: f32 = 64.0;
const ABOUT_NAME_MIN: f32 = 40.0;
const ABOUT_NAME_BOTTOM: f32 = 56.0;
const ABOUT_FADE: f32 = 0.4;
const ABOUT_FADE_OPACITY: f32 = 0.55;
const ABOUT_MAX: usize = 150;
const CARD_VERSION: &str = "1";
pub(crate) const WIDTH: u32 = 1200;
pub(crate) const HEIGHT: u32 = 630;
const PAD: f32 = 64.0;
const SITE_ACCENT: [u8; 3] = [0x4f, 0x8b, 0xff];
const HEAD_CACHE: &str = "public, max-age=0, s-maxage=300, stale-while-revalidate=60";
const NO_STORE: &str = "no-store";
const CURRENT_CACHE: &str = "public, max-age=3600, s-maxage=3600";
const IMAGE_CACHE: &str = "public, max-age=300, s-maxage=300";
const STAND_IN_CACHE: &str = "public, max-age=60, s-maxage=60";
const CARD_BYTES: usize = 150 * 1024;
const JPEG_QUALITY: [u8; 4] = [85, 75, 65, 55];
const RENDER_WAIT: Duration = Duration::from_secs(3);
const PICTURES_WITHIN: Duration = Duration::from_secs(2);
const FILES_AT_ONCE: usize = 8;
const KEEP_FOR: Duration = Duration::from_secs(600);
const KEPT_CARDS: usize = 96;
const SOURCE_SIDE: u32 = 4096;
const SOURCE_ALLOC: u64 = 128 * 1024 * 1024;

static RENDERING: Semaphore = Semaphore::const_new(2);

pub(crate) fn attr(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            '[' => out.push_str("&#91;"),
            ']' => out.push_str("&#93;"),
            '{' => out.push_str("&#123;"),
            '}' => out.push_str("&#125;"),
            c if c.is_control() || matches!(c, '\u{fffe}' | '\u{ffff}') => out.push(' '),
            c => out.push(c),
        }
    }
    out
}

pub(crate) fn flat(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

pub(crate) fn clip(text: &str, max: usize) -> String {
    let flat = flat(text);
    if flat.chars().count() <= max {
        return flat;
    }
    if max == 0 {
        return String::new();
    }
    let cut: String = flat.chars().take(max - 1).collect();
    format!("{}…", cut.trim_end())
}

fn fingerprint(parts: &[&str]) -> String {
    let mut h: u64 = 0xcbf29ce484222325;
    for part in parts.iter().chain(std::iter::once(&CARD_VERSION)) {
        for b in part.bytes().chain(std::iter::once(0x1f)) {
            h ^= u64::from(b);
            h = h.wrapping_mul(0x100000001b3);
        }
    }
    format!("{:012x}", h & 0xffff_ffff_ffff)
}

pub(crate) fn hex_color(raw: &str) -> Option<String> {
    let hex = raw.trim().strip_prefix('#')?;
    if !hex.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    match hex.len() {
        6 => Some(format!("#{}", hex.to_ascii_lowercase())),
        3 => Some(format!("#{}", hex.chars().flat_map(|c| [c, c]).collect::<String>().to_ascii_lowercase())),
        _ => None,
    }
}

fn rgb_of(hex: &str) -> [u8; 3] {
    let hex = hex.trim_start_matches('#');
    let at = |i: usize| hex.get(i..i + 2).and_then(|p| u8::from_str_radix(p, 16).ok()).unwrap_or(0);
    [at(0), at(2), at(4)]
}

fn luminance(rgb: [u8; 3]) -> f64 {
    let lin = rgb.map(|c| {
        let c = f64::from(c) / 255.0;
        if c <= 0.04045 { c / 12.92 } else { ((c + 0.055) / 1.055).powf(2.4) }
    });
    0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2]
}

pub(crate) fn contrast(a: [u8; 3], b: [u8; 3]) -> f64 {
    let (x, y) = (luminance(a), luminance(b));
    (x.max(y) + 0.05) / (x.min(y) + 0.05)
}

pub(crate) fn ink_on(fill: [u8; 3]) -> [u8; 3] {
    let (white, black) = ([0xff; 3], [0x00; 3]);
    if contrast(fill, white) >= contrast(fill, black) { white } else { black }
}

pub(crate) fn accent_of(color: &str) -> [u8; 3] {
    hex_color(color).map(|c| rgb_of(&c)).unwrap_or(SITE_ACCENT)
}

fn css(rgb: [u8; 3]) -> String {
    format!("#{:02x}{:02x}{:02x}", rgb[0], rgb[1], rgb[2])
}

pub(crate) fn face_hash(text: &str) -> u32 {
    let mut h: u32 = 0x811c9dc5;
    for unit in text.encode_utf16() {
        h ^= u32::from(unit);
        h = h.wrapping_mul(0x01000193);
    }
    h
}

pub(crate) fn face(name: &str) -> RgbaImage {
    let key = name.trim().to_lowercase();
    let h = face_hash(&key);
    let pick = |list: &[&str; 16], shift: u32| rgb_of(list[((h >> shift) & 0xf) as usize]);
    let palette = [rgb_of(OUTLINE), pick(&SKIN, 0), pick(&HAIR, 4), rgb_of(WHITE), rgb_of(BOW), pick(&CLOTHES, 8), pick(&BG, 12)];
    let mut img = RgbaImage::new(FACE_SIDE, FACE_SIDE);
    for (i, region) in FACE_MAP.bytes().take((FACE_SIDE * FACE_SIDE) as usize).enumerate() {
        let [r, g, b] = region.checked_sub(b'0').and_then(|n| palette.get(n as usize)).copied().unwrap_or([0, 0, 0]);
        img.put_pixel(i as u32 % FACE_SIDE, i as u32 / FACE_SIDE, image::Rgba([r, g, b, 255]));
    }
    img
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Head {
    pub(crate) title: String,
    pub(crate) og_title: String,
    pub(crate) description: String,
    pub(crate) url: String,
    pub(crate) image: String,
    pub(crate) sized: bool,
    pub(crate) theme: Option<String>,
    pub(crate) image_only: bool,
}

fn image_tags(image: &str) -> String {
    format!(
        "<meta property=\"og:image:type\" content=\"{}\">\n\
         <meta property=\"og:image:width\" content=\"{WIDTH}\">\n<meta property=\"og:image:height\" content=\"{HEIGHT}\">\n",
        image_type(image)
    )
}

fn image_type(image: &str) -> &'static str {
    let path = image.split('?').next().unwrap_or_default();
    if path.ends_with(".png") { Format::Png.mime() } else { Format::Jpeg.mime() }
}

impl Head {
    fn image_only_html(&self) -> String {
        let (title, url, image) = (attr(&self.title), attr(&self.url), attr(&self.image));
        let mut h = format!(
            "<title>{title}</title>\n\
             <link rel=\"canonical\" href=\"{url}\">\n\
             <meta property=\"og:type\" content=\"website\">\n\
             <meta property=\"og:url\" content=\"{url}\">\n\
             <meta property=\"og:image\" content=\"{image}\">\n"
        );
        if self.sized {
            h.push_str(&image_tags(&self.image));
        }
        h.push_str(&format!("<meta name=\"twitter:card\" content=\"summary_large_image\">\n<meta name=\"twitter:image\" content=\"{image}\">\n"));
        h
    }

    pub(crate) fn html(&self) -> String {
        if self.image_only {
            return self.image_only_html();
        }
        let (title, og_title, description, url, image) = (attr(&self.title), attr(&self.og_title), attr(&self.description), attr(&self.url), attr(&self.image));
        let mut h = format!(
            "<title>{title}</title>\n\
             <meta name=\"description\" content=\"{description}\">\n\
             <link rel=\"canonical\" href=\"{url}\">\n\
             <meta property=\"og:type\" content=\"website\">\n\
             <meta property=\"og:site_name\" content=\"{SITE}\">\n\
             <meta property=\"og:title\" content=\"{og_title}\">\n\
             <meta property=\"og:description\" content=\"{description}\">\n\
             <meta property=\"og:url\" content=\"{url}\">\n\
             <meta property=\"og:image\" content=\"{image}\">\n\
             <meta property=\"og:image:alt\" content=\"{og_title}\">\n"
        );
        if self.sized {
            h.push_str(&image_tags(&self.image));
        }
        h.push_str(&format!(
            "<meta name=\"twitter:card\" content=\"summary_large_image\">\n\
             <meta name=\"twitter:title\" content=\"{og_title}\">\n\
             <meta name=\"twitter:description\" content=\"{description}\">\n\
             <meta name=\"twitter:image\" content=\"{image}\">\n"
        ));
        if let Some(theme) = &self.theme {
            h.push_str(&format!("<meta name=\"theme-color\" content=\"{}\">\n", attr(theme)));
        }
        h
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Stripe {
    pub(crate) slug: String,
    pub(crate) hue: i16,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Live {
    pub(crate) threads: i64,
    pub(crate) boards: Vec<Stripe>,
}

fn grouped(n: i64) -> String {
    let digits = n.unsigned_abs().to_string();
    let mut out = String::new();
    for (i, c) in digits.chars().enumerate() {
        if i > 0 && (digits.len() - i).is_multiple_of(3) {
            out.push(',');
        }
        out.push(c);
    }
    if n < 0 { format!("-{out}") } else { out }
}

fn counted(n: i64, one: &str, many: &str) -> String {
    format!("{} {}", grouped(n), if n == 1 { one } else { many })
}

impl Live {
    fn totals(&self) -> String {
        format!("{} · {}", counted(self.boards.len() as i64, "board", "boards"), counted(self.threads, "thread", "threads"))
    }
}

fn site_version(live: Option<&Live>) -> String {
    let Some(live) = live else { return fingerprint(&["site", SITE_RENDER]) };
    let boards: Vec<String> = live.boards.iter().map(|b| format!("{}:{}", b.slug, b.hue)).collect();
    fingerprint(&["site", SITE_RENDER, &live.totals(), &boards.join(",")])
}

struct Memo {
    next: Option<Instant>,
    live: Option<Live>,
}

fn memo() -> &'static Mutex<Memo> {
    static MEMO: OnceLock<Mutex<Memo>> = OnceLock::new();
    MEMO.get_or_init(|| Mutex::new(Memo { next: None, live: None }))
}

static REFRESHING: AtomicBool = AtomicBool::new(false);

fn live_now() -> Option<Live> {
    memo().lock().ok()?.live.clone()
}

async fn load_live(db: &PgPool) -> Result<Live, sqlx::Error> {
    let (threads,): (i64,) = sqlx::query_as(
        "SELECT count(*)::bigint FROM board_threads t JOIN boards b ON b.id = t.board_id
         WHERE b.archived_at IS NULL AND t.archived_at IS NULL",
    )
    .fetch_one(db)
    .await?;
    let boards: Vec<(String, i16)> = sqlx::query_as("SELECT b.slug, b.hue FROM boards b WHERE b.archived_at IS NULL ORDER BY b.position, b.slug").fetch_all(db).await?;
    Ok(Live { threads, boards: boards.into_iter().map(|(slug, hue)| Stripe { slug, hue }).collect() })
}

struct Refreshing;

impl Drop for Refreshing {
    fn drop(&mut self) {
        REFRESHING.store(false, Ordering::Release);
    }
}

fn refresh_live(db: &PgPool) {
    let due = memo().lock().map(|m| m.next.is_none_or(|n| Instant::now() >= n)).unwrap_or(false);
    if !due || REFRESHING.swap(true, Ordering::AcqRel) {
        return;
    }
    let db = db.clone();
    tokio::spawn(async move {
        let _flag = Refreshing;
        reload_live(&db).await;
    });
}

async fn reload_live(db: &PgPool) {
    let got = tokio::time::timeout(LIVE_WAIT, load_live(db)).await;
    if let Ok(mut m) = memo().lock() {
        match got {
            Ok(Ok(live)) => {
                m.live = Some(live);
                m.next = Some(Instant::now() + LIVE_FOR);
            }
            Ok(Err(e)) => {
                log::warn!("postgres: site card numbers: {e}");
                m.next = Some(Instant::now() + LIVE_RETRY);
            }
            Err(_) => {
                log::warn!("postgres: site card numbers timed out");
                m.next = Some(Instant::now() + LIVE_RETRY);
            }
        }
    }
}

pub(crate) fn site_head(origin: &str) -> Head {
    site_head_with(origin, live_now().as_ref())
}

fn site_head_with(origin: &str, live: Option<&Live>) -> Head {
    Head {
        title: SITE.to_owned(),
        og_title: SITE.to_owned(),
        description: SITE_DESCRIPTION.to_owned(),
        url: format!("{origin}/"),
        image: format!("{origin}/api/og/site.jpg?v={}", site_version(live)),
        sized: true,
        theme: Some(SITE_THEME.to_owned()),
        image_only: false,
    }
}

#[derive(Clone, Debug)]
pub(crate) struct GroupCard {
    pub(crate) name: String,
    pub(crate) slug: String,
    pub(crate) title: Option<String>,
    pub(crate) tag: Option<i32>,
    pub(crate) color: String,
    pub(crate) text_color: Option<String>,
    pub(crate) about: String,
    pub(crate) members: i64,
    pub(crate) icon: Option<i64>,
    pub(crate) banner: Option<i64>,
    pub(crate) public: bool,
    pub(crate) adult: bool,
}

impl GroupCard {
    pub(crate) fn shown(&self) -> bool {
        crate::moderate::roster_public(self.public, self.adult)
    }

    fn title(&self) -> String {
        if let Some(title) = self.title.as_deref().map(flat).filter(|t| !t.is_empty()) {
            return title;
        }
        self.tag
            .and_then(|t| self.name.strip_suffix(&format!("-{t:04}")))
            .filter(|head| !head.is_empty())
            .unwrap_or(&self.name)
            .to_owned()
    }

    fn format(&self) -> Format {
        if self.icon.is_none() && self.banner.is_none() { Format::Png } else { Format::Jpeg }
    }

    fn members_words(&self) -> String {
        if self.members == 1 {
            "1 member".to_owned()
        } else {
            format!("{} members", self.members)
        }
    }

    fn ink(&self) -> Option<[u8; 3]> {
        self.text_color.as_deref().and_then(hex_color).map(|c| rgb_of(&c))
    }

    fn version(&self) -> String {
        let (members, icon, banner, accent) = (self.members_words(), format!("{:?}", self.icon), format!("{:?}", self.banner), css(accent_of(&self.color)));
        let ink = self.ink().map_or_else(|| "auto".to_owned(), css);
        fingerprint(&["group", GROUP_RENDER, &self.name, &self.slug, &self.title(), &accent, &ink, &members, &icon, &banner, &flat(&self.about)])
    }
}

pub(crate) fn group_head(origin: &str, card: Option<&GroupCard>) -> Head {
    let Some(card) = card.filter(|c| c.shown()) else {
        return site_head(origin);
    };
    let title = card.title();
    let about = flat(&card.about);
    let lead = if about.is_empty() { card.members_words() } else { about };
    Head {
        title: format!("join {title} · {SITE}"),
        og_title: format!("join {title}"),
        description: clip(&lead, ABOUT_MAX),
        url: format!("{origin}/groups/{}", card.slug),
        image: format!("{origin}/api/og/groups/{}.{}?v={}", card.slug, card.format().ext(), card.version()),
        sized: true,
        theme: hex_color(&card.color),
        image_only: false,
    }
}

#[derive(Clone, Debug)]
pub(crate) struct Recent {
    pub(crate) num: i64,
    pub(crate) subject: String,
    pub(crate) replies: i64,
    pub(crate) thumb: Option<uuid::Uuid>,
    pub(crate) poster: Option<String>,
}

impl Recent {
    fn bury_seed(&self, slug: &str) -> String {
        self.poster.clone().unwrap_or_else(|| format!("{slug}/{}", self.num))
    }
}

#[derive(Clone, Debug)]
pub(crate) struct BoardCard {
    pub(crate) slug: String,
    pub(crate) description: String,
    pub(crate) category: String,
    pub(crate) hue: i16,
    pub(crate) threads: i64,
    pub(crate) posts: i64,
    pub(crate) recent: Vec<Recent>,
}

impl BoardCard {
    fn name(&self) -> String {
        format!("/{}/", self.slug)
    }

    fn format(&self) -> Format {
        if self.recent.iter().any(|r| r.thumb.is_some()) { Format::Jpeg } else { Format::Png }
    }

    fn stats(&self) -> String {
        let category = flat(&self.category);
        let counts = [counted(self.threads, "thread", "threads"), counted(self.posts, "post", "posts")];
        std::iter::once(category).filter(|c| !c.is_empty()).chain(counts).collect::<Vec<_>>().join(" · ")
    }

    fn version(&self) -> String {
        let recent: Vec<String> = self.recent.iter().map(|r| format!("{}|{}|{}|{:?}|{:?}", r.num, flat(&r.subject), r.replies, r.thumb, r.poster)).collect();
        fingerprint(&["board", BOARD_RENDER, &self.slug, &flat(&self.description), &self.stats(), &self.hue.to_string(), &recent.join("\u{1e}")])
    }

    fn summary(&self) -> String {
        let about = flat(&self.description);
        let category = flat(&self.category);
        let lead = [about, category].into_iter().filter(|p| !p.is_empty()).collect::<Vec<_>>();
        let tail = match self.recent.first().filter(|_| self.threads > 0) {
            Some(latest) => format!("{}, {}. Latest: “{}”", counted(self.threads, "thread", "threads"), counted(self.posts, "post", "posts"), flat(&latest.subject)),
            None => "no threads yet, be the first to post.".to_owned(),
        };
        lead.into_iter().chain(std::iter::once(tail)).collect::<Vec<_>>().join(" · ")
    }
}

pub(crate) fn board_head(origin: &str, card: Option<&BoardCard>) -> Head {
    let Some(card) = card else {
        return site_head(origin);
    };
    let title = if card.threads > 0 { format!("{} on {SITE}", card.name()) } else { format!("{} on {SITE} (new board)", card.name()) };
    Head {
        title: title.clone(),
        og_title: title,
        description: clip(&card.summary(), ABOUT_MAX),
        url: format!("{origin}/board/{}", card.slug),
        image: format!("{origin}/api/og/board/{}.{}?v={}", card.slug, card.format().ext(), card.version()),
        sized: true,
        theme: Some(css(stripe_rgb(card.hue))),
        image_only: false,
    }
}

fn about_version(p: &Profile) -> String {
    fingerprint(&["about", ABOUT_RENDER, &p.name, &format!("{:?}", p.avatar)])
}

fn page_version(p: &Profile, layout: &str) -> String {
    fingerprint(&["about-page", PAGE_RENDER, &p.name, &format!("{:?}", p.avatar), layout])
}

pub(crate) fn about_head(origin: &str, p: &Profile, layout: Option<&str>) -> Head {
    let version = layout.map_or_else(|| about_version(p), |l| page_version(p, l));
    let format = if layout.is_none() && p.avatar.is_none() { Format::Png } else { Format::Jpeg };
    Head {
        title: format!("{} · about · {SITE}", p.name),
        og_title: String::new(),
        description: String::new(),
        url: format!("{origin}/profile/{}", p.name),
        image: format!("{origin}/api/og/about/{}.{}?v={version}", p.name, format.ext()),
        sized: true,
        theme: None,
        image_only: true,
    }
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum Route {
    Group(String),
    About(String),
    Board(String),
    Thread(String, String),
    Post(String, String, i64),
    Site,
}

fn board_slug(raw: &str) -> Option<String> {
    let slug = raw.to_lowercase();
    ((1..=32).contains(&slug.len()) && slug.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())).then_some(slug)
}

pub(crate) fn route_of(path: &str) -> Route {
    let path = path.trim_matches('/').to_lowercase();
    let in_thread = |board: &str, slug: &str| thread::valid_board(board) && thread::valid_slug(slug);
    match path.split('/').collect::<Vec<_>>().as_slice() {
        ["groups", slug] if valid_name(slug) => Route::Group((*slug).to_owned()),
        ["about-me" | "profile", name] if valid_name(name) => Route::About((*name).to_owned()),
        ["board", slug] => board_slug(slug).map_or(Route::Site, Route::Board),
        ["board", board, slug] if in_thread(board, slug) => Route::Thread((*board).to_owned(), (*slug).to_owned()),
        ["board", board, slug, no] if in_thread(board, slug) => post::valid_no(no).map_or(Route::Site, |no| Route::Post((*board).to_owned(), (*slug).to_owned(), no)),
        _ => Route::Site,
    }
}

async fn about_card(s: &AppState, origin: &str, name: &str) -> Response {
    match profile::load_profile(&s.db, name).await {
        Ok(Some(p)) => match crate::about_blocks::published(s, name).await {
            Ok(page) => head_out(&about_head(origin, &p, page.layout().as_deref()), HEAD_CACHE),
            Err(e) => {
                log::warn!("about card layout for {name}: {e:?}");
                head_out(&about_head(origin, &p, None), NO_STORE)
            }
        },
        Ok(None) => head_out(&site_head(origin), HEAD_CACHE),
        Err(e) => {
            log::warn!("postgres: about card for {name}: {e}");
            head_out(&site_head(origin), NO_STORE)
        }
    }
}

async fn load_group(db: &PgPool, name: &str) -> Result<Option<GroupCard>, sqlx::Error> {
    #[allow(clippy::type_complexity)]
    let row: Option<(String, String, Option<String>, Option<i32>, String, Option<String>, String, i64, Option<i64>, Option<i64>, bool, bool)> = sqlx::query_as(
        "SELECT g.name, COALESCE(g.slug, g.name), g.title, g.tag, g.color, g.text_color, g.about,
                (SELECT count(*) FROM memberships m WHERE m.group_name = g.name),
                (EXTRACT(EPOCH FROM g.icon_at))::bigint,
                (EXTRACT(EPOCH FROM g.banner_at))::bigint,
                g.public, g.adult_content
         FROM groups g WHERE g.name = $1 OR g.name = (SELECT a.group_name FROM group_slugs a WHERE a.slug = $1)
         ORDER BY g.name = $1 DESC LIMIT 1",
    )
    .bind(name)
    .fetch_optional(db)
    .await?;
    Ok(row.map(|(name, slug, title, tag, color, text_color, about, members, icon, banner, public, adult)| GroupCard { name, slug, title, tag, color, text_color, about, members, icon, banner, public, adult }))
}

async fn load_board(db: &PgPool, slug: &str) -> Result<Option<BoardCard>, sqlx::Error> {
    let row: Option<(uuid::Uuid, String, String, String, i16, i64, i64)> = sqlx::query_as(
        "SELECT b.id, b.slug, b.description, b.category, b.hue, b.thread_count::bigint,
                (SELECT count(*) + COALESCE(sum(t.reply_count), 0) FROM board_threads t WHERE t.board_id = b.id AND t.archived_at IS NULL)::bigint
         FROM boards b WHERE b.slug = $1 AND b.archived_at IS NULL",
    )
    .bind(slug)
    .fetch_optional(db)
    .await?;
    let Some((id, slug, description, category, hue, threads, posts)) = row else { return Ok(None) };
    #[allow(clippy::type_complexity)]
    let recent: Vec<(i64, String, i64, Option<uuid::Uuid>, Option<String>)> = sqlx::query_as(
        "SELECT op.public_id, t.subject, t.reply_count::bigint,
                (SELECT i.id FROM chat_images i WHERE i.id = t.thumb_image_id AND i.posted_kind = 'public' AND NOT i.nsfw AND NOT i.graphic
                   AND NOT EXISTS (SELECT 1 FROM media_removed r WHERE r.id = i.id)),
                CASE WHEN op.as_account THEN u.name END
         FROM board_threads t JOIN board_posts op ON op.thread_id = t.id AND op.is_op LEFT JOIN users u ON op.as_account AND u.id = op.author_id
         WHERE t.board_id = $1 AND t.archived_at IS NULL
         ORDER BY t.sunk ASC, t.bumped_at DESC, t.id DESC
         LIMIT $2",
    )
    .bind(id)
    .bind(BOARD_TILES as i64)
    .fetch_all(db)
    .await?;
    let recent = recent.into_iter().map(|(num, subject, replies, thumb, poster)| Recent { num, subject, replies, thumb, poster }).collect();
    Ok(Some(BoardCard { slug, description, category, hue, threads, posts, recent }))
}

fn head_out(head: &Head, cache: &'static str) -> Response {
    let mut res = (StatusCode::OK, [(header::CACHE_CONTROL, cache)], Html(head.html())).into_response();
    res.headers_mut().remove(header::SET_COOKIE);
    res
}

pub(crate) fn group_slug_in(path: &str) -> Option<(String, String)> {
    let path = path.trim_start_matches('/');
    let rest = path.strip_prefix("groups/")?;
    let (slug, tail) = rest.split_once('/').map_or((rest, ""), |(a, b)| (a, b));
    let slug = slug.to_lowercase();
    valid_name(&slug).then(|| (slug, tail.to_owned()))
}

pub(crate) fn moved_url(origin: &str, slug: &str, tail: &str, query: Option<&str>) -> String {
    let tail = tail.trim_end_matches('/');
    let mut url = if tail.is_empty() { format!("{origin}/groups/{slug}") } else { format!("{origin}/groups/{slug}/{tail}") };
    if let Some(q) = query.filter(|q| !q.is_empty()) {
        url.push('?');
        url.push_str(q);
    }
    url
}

async fn moved(s: &AppState, origin: &str, path: &str, query: Option<&str>) -> Option<Response> {
    let (slug, tail) = group_slug_in(path)?;
    let key = crate::groups::key_of(&s.db, &slug).await.ok()??;
    let canonical = crate::groups::slug_of(&s.db, &key).await.ok()??;
    if canonical == slug {
        return None;
    }
    let to = moved_url(origin, &canonical, &tail, query);
    let mut res = (StatusCode::MOVED_PERMANENTLY, [(header::LOCATION, to.as_str()), (header::CACHE_CONTROL, HEAD_CACHE)]).into_response();
    res.headers_mut().remove(header::SET_COOKIE);
    Some(res)
}

async fn thread_tags(s: &AppState, origin: &str, board: &str, slug: &str) -> Response {
    match thread::load(&s.db, board, slug).await {
        Ok(card) => head_out(&thread::thread_head(origin, card.as_ref()), HEAD_CACHE),
        Err(e) => {
            log::warn!("postgres: share card for /{board}/{slug}: {e}");
            head_out(&site_head(origin), NO_STORE)
        }
    }
}

async fn head_for(s: &AppState, headers: &HeaderMap, path: &str, query: Option<&str>) -> Response {
    let origin = profile::origin(profile::public_url(), headers);
    if let Some(res) = moved(s, &origin, path, query).await {
        return res;
    }
    refresh_live(&s.db);
    match route_of(path) {
        Route::Group(name) => match load_group(&s.db, &name).await {
            Ok(card) => head_out(&group_head(&origin, card.as_ref()), HEAD_CACHE),
            Err(e) => {
                log::warn!("postgres: share card for {name}: {e}");
                head_out(&site_head(&origin), NO_STORE)
            }
        },
        Route::About(name) => about_card(s, &origin, &name).await,
        Route::Board(slug) => match load_board(&s.db, &slug).await {
            Ok(card) => head_out(&board_head(&origin, card.as_ref()), HEAD_CACHE),
            Err(e) => {
                log::warn!("postgres: board card for {slug}: {e}");
                head_out(&site_head(&origin), NO_STORE)
            }
        },
        Route::Thread(board, slug) => thread_tags(s, &origin, &board, &slug).await,
        Route::Post(board, slug, no) => match post::load(&s.db, &board, &slug, no).await {
            Ok(Some(card)) => head_out(&post::post_head(&origin, &card), HEAD_CACHE),
            Ok(None) => thread_tags(s, &origin, &board, &slug).await,
            Err(e) => {
                log::warn!("postgres: share card for /{board}/{slug}/{no}: {e}");
                head_out(&site_head(&origin), NO_STORE)
            }
        },
        Route::Site => head_out(&site_head(&origin), HEAD_CACHE),
    }
}

async fn head_root(State(s): State<AppState>, headers: HeaderMap) -> Response {
    head_for(&s, &headers, "", None).await
}

async fn head_at(State(s): State<AppState>, headers: HeaderMap, Path(rest): Path<String>, RawQuery(query): RawQuery) -> Response {
    head_for(&s, &headers, &rest, query.as_deref()).await
}

fn font() -> &'static ttf_parser::Face<'static> {
    static FONT: OnceLock<ttf_parser::Face<'static>> = OnceLock::new();
    FONT.get_or_init(|| ttf_parser::Face::parse(GEIST_BOLD, 0).expect("geist bold parses"))
}

pub(crate) fn text_width(text: &str, size: f32) -> f32 {
    width_in(font(), text, size)
}

fn width_in(f: &ttf_parser::Face<'static>, text: &str, size: f32) -> f32 {
    let upem = f32::from(f.units_per_em());
    let units: f32 = text.chars().map(|c| f.glyph_index(c).and_then(|g| f.glyph_hor_advance(g)).map(f32::from).unwrap_or(upem * 0.55)).sum();
    units * size / upem
}

pub(crate) fn fit(text: &str, max_width: f32, big: f32, small: f32) -> (String, f32) {
    let mut size = big;
    while size > small && text_width(text, size) > max_width {
        size -= 4.0;
    }
    let size = size.max(small);
    if text_width(text, size) <= max_width {
        return (text.to_owned(), size);
    }
    let mut chars: Vec<char> = text.chars().collect();
    while !chars.is_empty() {
        chars.pop();
        let cut = format!("{}…", chars.iter().collect::<String>().trim_end());
        if text_width(&cut, size) <= max_width {
            return (cut, size);
        }
    }
    ("…".to_owned(), size)
}

fn decode(bytes: &[u8]) -> Option<DynamicImage> {
    let mut reader = ImageReader::new(Cursor::new(bytes)).with_guessed_format().ok()?;
    let mut limits = Limits::default();
    limits.max_image_width = Some(SOURCE_SIDE);
    limits.max_image_height = Some(SOURCE_SIDE);
    limits.max_alloc = Some(SOURCE_ALLOC);
    reader.limits(limits);
    reader.decode().ok()
}

fn data_uri(img: &DynamicImage, format: ImageFormat) -> Option<String> {
    let mut out = Cursor::new(Vec::new());
    match format {
        ImageFormat::Jpeg => DynamicImage::ImageRgb8(img.to_rgb8()).write_to(&mut out, ImageFormat::Jpeg).ok()?,
        _ => img.write_to(&mut out, ImageFormat::Png).ok()?,
    }
    let mime = if format == ImageFormat::Jpeg { "image/jpeg" } else { "image/png" };
    Some(format!("data:{mime};base64,{}", STANDARD.encode(out.into_inner())))
}

pub(crate) struct GroupArt {
    pub(crate) background: Option<Vec<u8>>,
    pub(crate) accent: [u8; 3],
    pub(crate) ink: Option<[u8; 3]>,
    pub(crate) icon: Option<Vec<u8>>,
    pub(crate) seed: String,
    pub(crate) name: String,
    pub(crate) members: String,
    pub(crate) about: String,
}

fn medium() -> &'static ttf_parser::Face<'static> {
    static MEDIUM: OnceLock<ttf_parser::Face<'static>> = OnceLock::new();
    MEDIUM.get_or_init(|| ttf_parser::Face::parse(GEIST_MEDIUM, 0).expect("geist medium parses"))
}

fn semibold() -> &'static ttf_parser::Face<'static> {
    static SEMIBOLD: OnceLock<ttf_parser::Face<'static>> = OnceLock::new();
    SEMIBOLD.get_or_init(|| ttf_parser::Face::parse(GEIST_SEMIBOLD, 0).expect("geist semibold parses"))
}

fn baseline(f: &ttf_parser::Face<'static>, middle: f32, size: f32) -> f32 {
    let upem = f32::from(f.units_per_em());
    let (ascent, descent) = (f32::from(f.ascender()) / upem, -f32::from(f.descender()) / upem);
    middle + size * (ascent - descent) / 2.0
}

pub(crate) fn ellipsize(f: &ttf_parser::Face<'static>, text: &str, size: f32, max_width: f32) -> String {
    if width_in(f, text, size) <= max_width {
        return text.to_owned();
    }
    let mut chars: Vec<char> = text.chars().collect();
    while !chars.is_empty() {
        chars.pop();
        let cut = format!("{}…", chars.iter().collect::<String>().trim_end());
        if width_in(f, &cut, size) <= max_width {
            return cut;
        }
    }
    String::new()
}

pub(crate) fn group_svg(art: &GroupArt) -> String {
    let w = WIDTH as f32;
    let h = HEIGHT as f32;
    let right = w - CARD_INSET;
    let accent = css(art.accent);
    let ink = css(art.ink.unwrap_or_else(|| ink_on(art.accent)));
    let banner = art
        .background
        .as_deref()
        .and_then(decode)
        .map(|img| img.resize_to_fill(WIDTH, CARD_BANNER as u32, FilterType::Triangle))
        .and_then(|img| data_uri(&img, ImageFormat::Jpeg))
        .map(|uri| format!("<image x=\"0\" y=\"0\" width=\"{w}\" height=\"{CARD_BANNER}\" preserveAspectRatio=\"xMidYMid slice\" xlink:href=\"{uri}\"/>"))
        .unwrap_or_else(|| bury::banner(WIDTH, CARD_BANNER as u32, art.accent, &art.seed));
    let inner = CARD_ICON - CARD_ICON_BORDER * 2.0;
    let (icon_uri, pixelated) = match art.icon.as_deref().and_then(decode) {
        Some(img) => (data_uri(&img.resize_to_fill(inner as u32, inner as u32, FilterType::Lanczos3), ImageFormat::Png), false),
        None => (data_uri(&DynamicImage::ImageRgba8(bury::mark(inner as u32, art.accent, &art.seed)), ImageFormat::Png), true),
    };
    let (ix, iy) = (CARD_INSET + CARD_ICON_BORDER, CARD_ICON_TOP + CARD_ICON_BORDER);
    let inner_radius = (CARD_ICON_RADIUS - CARD_ICON_BORDER).max(0.0);
    let rendering = if pixelated { " image-rendering=\"optimizeSpeed\"" } else { "" };
    let icon = icon_uri
        .map(|uri| format!("<image x=\"{ix}\" y=\"{iy}\" width=\"{inner}\" height=\"{inner}\" preserveAspectRatio=\"xMidYMid slice\" clip-path=\"url(#icon)\"{rendering} xlink:href=\"{uri}\"/>"))
        .unwrap_or_default();
    let middle = CARD_ROW_TOP + CARD_ROW_HEIGHT / 2.0;
    let members_width = width_in(semibold(), &art.members, CARD_MEMBERS_SIZE);
    let members_x = right - members_width;
    let person_x = members_x - CARD_PERSON_GAP - CARD_PERSON;
    let person_scale = CARD_PERSON / 24.0;
    let name_room = person_x - CARD_ROW_GAP - CARD_TEXT_X;
    let name = ellipsize(font(), &art.name, CARD_NAME_SIZE, name_room);
    let about = ellipsize(medium(), &flat(&art.about), CARD_ABOUT_SIZE, right - CARD_INSET);
    let about_middle = CARD_ABOUT_TOP + CARD_ABOUT_SIZE * CARD_ABOUT_LINE / 2.0;
    let about_text = if about.is_empty() {
        String::new()
    } else {
        format!(
            "<text x=\"{CARD_INSET}\" y=\"{y}\" font-family=\"Geist\" font-weight=\"500\" font-size=\"{CARD_ABOUT_SIZE}\" fill=\"{ink}\" fill-opacity=\"{CARD_META_OPACITY}\">{text}</text>",
            y = baseline(medium(), about_middle, CARD_ABOUT_SIZE),
            text = attr(&about),
        )
    };
    format!(
        "<svg xmlns=\"http://www.w3.org/2000/svg\" xmlns:xlink=\"http://www.w3.org/1999/xlink\" width=\"{w}\" height=\"{h}\" viewBox=\"0 0 {w} {h}\">\
         <defs><clipPath id=\"icon\"><rect x=\"{ix}\" y=\"{iy}\" width=\"{inner}\" height=\"{inner}\" rx=\"{inner_radius}\"/></clipPath></defs>\
         <rect width=\"{w}\" height=\"{h}\" fill=\"{accent}\"/>\
         {banner}\
         <rect y=\"{seam_y}\" width=\"{w}\" height=\"{CARD_SEAM}\" fill=\"#000000\" fill-opacity=\"0.18\"/>\
         <rect x=\"{CARD_INSET}\" y=\"{CARD_ICON_TOP}\" width=\"{CARD_ICON}\" height=\"{CARD_ICON}\" rx=\"{CARD_ICON_RADIUS}\" fill=\"{accent}\"/>\
         {icon}\
         <text x=\"{CARD_TEXT_X}\" y=\"{name_y}\" font-family=\"Geist\" font-weight=\"700\" font-size=\"{CARD_NAME_SIZE}\" fill=\"{ink}\">{name}</text>\
         <path transform=\"translate({person_x} {person_y}) scale({person_scale})\" d=\"{PERSON_PATH}\" fill=\"{ink}\" fill-opacity=\"{CARD_META_OPACITY}\"/>\
         <text x=\"{members_x}\" y=\"{members_y}\" font-family=\"Geist\" font-weight=\"600\" font-size=\"{CARD_MEMBERS_SIZE}\" fill=\"{ink}\" fill-opacity=\"{CARD_META_OPACITY}\">{members}</text>\
         {about_text}\
         </svg>",
        seam_y = CARD_BANNER - CARD_SEAM,
        name = attr(&name),
        name_y = baseline(font(), middle, CARD_NAME_SIZE),
        person_y = middle - CARD_PERSON / 2.0,
        members_y = baseline(semibold(), middle, CARD_MEMBERS_SIZE),
        members = attr(&art.members),
    )
}

fn site_icon_uri() -> &'static str {
    static URI: OnceLock<String> = OnceLock::new();
    URI.get_or_init(|| {
        let side = SITE_ICON_SIDE as u32;
        decode(SITE_ICON).and_then(|icon| data_uri(&icon.resize_exact(side, side, FilterType::Lanczos3), ImageFormat::Png)).unwrap_or_default()
    })
}

fn girl_alpha() -> &'static [u8] {
    static ALPHA: OnceLock<Vec<u8>> = OnceLock::new();
    ALPHA.get_or_init(|| {
        let Some(icon) = decode(SITE_ICON) else { return Vec::new() };
        let small = icon.resize_exact(SITE_GIRL, SITE_GIRL, FilterType::Triangle).to_rgba8();
        small
            .pixels()
            .map(|p| {
                let [r, g, b, a] = p.0.map(|c| f64::from(c) / 255.0);
                let once = (0.2125 * r + 0.7154 * g + 0.0721 * b) * a;
                let stacked = 1.0 - (1.0 - once).powi(SITE_GIRL_LAYERS as i32);
                (stacked * 255.0).round() as u8
            })
            .collect()
    })
}

fn girl_uri(hue: i16) -> Option<String> {
    static GIRLS: OnceLock<Mutex<HashMap<i16, String>>> = OnceLock::new();
    let girls = GIRLS.get_or_init(|| Mutex::new(HashMap::new()));
    if let Some(uri) = girls.lock().ok()?.get(&hue) {
        return Some(uri.clone());
    }
    let uri = tinted_girl(hue)?;
    girls.lock().ok()?.insert(hue, uri.clone());
    Some(uri)
}

fn tinted_girl(hue: i16) -> Option<String> {
    let alpha = girl_alpha();
    let [r, g, b] = tint_rgb(hue);
    let img = RgbaImage::from_fn(SITE_GIRL, SITE_GIRL, |x, y| image::Rgba([r, g, b, alpha.get((y * SITE_GIRL + x) as usize).copied().unwrap_or(0)]));
    data_uri(&DynamicImage::ImageRgba8(img), ImageFormat::Png)
}

fn hsl(h: f64, s: f64, l: f64) -> [u8; 3] {
    let c = (1.0 - (2.0 * l - 1.0).abs()) * s;
    let hp = (h.rem_euclid(360.0)) / 60.0;
    let x = c * (1.0 - (hp % 2.0 - 1.0).abs());
    let (r, g, b) = match hp as u32 {
        0 => (c, x, 0.0),
        1 => (x, c, 0.0),
        2 => (0.0, c, x),
        3 => (0.0, x, c),
        4 => (x, 0.0, c),
        _ => (c, 0.0, x),
    };
    let m = l - c / 2.0;
    [r, g, b].map(|v| ((v + m) * 255.0).round().clamp(0.0, 255.0) as u8)
}

fn site_stripes(live: Option<&Live>) -> Vec<Stripe> {
    let boards = live.map(|l| l.boards.clone()).filter(|b| !b.is_empty());
    let mut out = boards.unwrap_or_else(|| SITE_BOARDS.iter().map(|(slug, hue)| Stripe { slug: (*slug).to_owned(), hue: *hue }).collect());
    out.truncate(SITE_MAX_STRIPES);
    out
}

fn hatch(w: f32, h: f32, gap: f32) -> String {
    let period = gap * std::f32::consts::SQRT_2;
    let mut d = String::new();
    let mut c = 0.0;
    while c - h < w {
        d.push_str(&format!("M{c} 0H{right}L{low_right} {h}H{low_left}Z", right = c + period / 2.0, low_right = c + period / 2.0 - h, low_left = c - h));
        c += period;
    }
    d
}

pub(crate) fn stripe_rgb(hue: i16) -> [u8; 3] {
    hsl(f64::from(hue), 0.75, 0.58)
}

fn tint_rgb(hue: i16) -> [u8; 3] {
    hsl(f64::from(hue), 1.0, 0.91)
}

pub(crate) fn site_svg(live: Option<&Live>) -> String {
    let w = WIDTH as f32;
    let h = HEIGHT as f32;
    let icon = site_icon_uri();
    let stripes = site_stripes(live);
    let band = w / stripes.len() as f32;
    let girl = SITE_GIRL as f32;
    let mut banner = String::new();
    let mut girls = String::new();
    let mut slugs = String::new();
    for (i, stripe) in stripes.iter().enumerate() {
        let x = i as f32 * band;
        let color = css(stripe_rgb(stripe.hue));
        banner.push_str(&format!("<rect x=\"{x}\" y=\"0\" width=\"{band}\" height=\"{SITE_BANNER}\" fill=\"{color}\"/>"));
        if let Some(uri) = girl_uri(stripe.hue) {
            girls.push_str(&format!(
                "<image x=\"{gx}\" y=\"{gy}\" width=\"{girl}\" height=\"{girl}\" xlink:href=\"{uri}\"/>",
                gx = x + band / 2.0 - girl / 2.0,
                gy = SITE_GIRL_TOPS[i % 2],
            ));
        }
        let slug = format!("/{}/", stripe.slug);
        let tx = x + 14.0;
        slugs.push_str(&format!(
            "<rect x=\"{bx}\" y=\"18\" width=\"{bw}\" height=\"32\" fill=\"{SITE_INK}\"/>\
             <text x=\"{tx}\" y=\"41\" font-family=\"Geist\" font-weight=\"700\" font-size=\"{SITE_SLUG_SIZE}\" fill=\"{color}\">{slug}</text>",
            bx = tx - 6.0,
            bw = (slug.chars().count() as f32 * 13.5 + 12.0).min(band - 16.0),
            slug = attr(&ellipsize(font(), &slug, SITE_SLUG_SIZE, band - 34.0)),
        ));
    }
    let tagline = ellipsize(medium(), SITE_DESCRIPTION, SITE_TAGLINE_SIZE, w - SITE_ICON_X * 2.0);
    let stat = live.map(Live::totals).map(|totals| {
        let width = SITE_STAT_WIDTH.max(width_in(font(), &totals, SITE_STAT_SIZE) + 36.0);
        format!(
            "<rect x=\"{SITE_ICON_X}\" y=\"554\" width=\"{width}\" height=\"52\" fill=\"{SITE_INK}\"/>\
             <text x=\"{tx}\" y=\"591\" font-family=\"Geist\" font-weight=\"700\" font-size=\"{SITE_STAT_SIZE}\" fill=\"{SITE_BAND}\">{text}</text>",
            tx = SITE_ICON_X + 18.0,
            text = attr(&totals),
        )
    });
    let (rim_x, rim_y, rim_side) = (SITE_ICON_X - SITE_ICON_RIM, SITE_ICON_Y - SITE_ICON_RIM, SITE_ICON_SIDE + SITE_ICON_RIM * 2.0);
    format!(
        "<svg xmlns=\"http://www.w3.org/2000/svg\" xmlns:xlink=\"http://www.w3.org/1999/xlink\" width=\"{w}\" height=\"{h}\" viewBox=\"0 0 {w} {h}\">\
         <defs>\
         <clipPath id=\"banner\"><rect x=\"0\" y=\"0\" width=\"{w}\" height=\"{SITE_BANNER}\"/></clipPath>\
         <clipPath id=\"square\"><rect x=\"{SITE_ICON_X}\" y=\"{SITE_ICON_Y}\" width=\"{SITE_ICON_SIDE}\" height=\"{SITE_ICON_SIDE}\" rx=\"{SITE_ICON_RADIUS}\"/></clipPath>\
         </defs>\
         {banner}\
         <path d=\"{hatch}\" clip-path=\"url(#banner)\" fill=\"#000000\" fill-opacity=\"0.10\"/>\
         <g clip-path=\"url(#banner)\">{girls}</g>\
         {slugs}\
         <rect x=\"0\" y=\"{SITE_BANNER}\" width=\"{w}\" height=\"{band_h}\" fill=\"{SITE_BAND}\"/>\
         <rect x=\"{rim_x}\" y=\"{rim_y}\" width=\"{rim_side}\" height=\"{rim_side}\" rx=\"{rim_r}\" fill=\"#ffffff\"/>\
         <rect x=\"{SITE_ICON_X}\" y=\"{SITE_ICON_Y}\" width=\"{SITE_ICON_SIDE}\" height=\"{SITE_ICON_SIDE}\" rx=\"{SITE_ICON_RADIUS}\" fill=\"#15171a\"/>\
         <image x=\"{SITE_ICON_X}\" y=\"{SITE_ICON_Y}\" width=\"{SITE_ICON_SIDE}\" height=\"{SITE_ICON_SIDE}\" clip-path=\"url(#square)\" xlink:href=\"{icon}\"/>\
         <text x=\"{SITE_NAME_X}\" y=\"440\" font-family=\"Geist\" font-weight=\"700\" font-size=\"{SITE_NAME_SIZE}\" letter-spacing=\"-8\" fill=\"{SITE_INK}\">{SITE}</text>\
         {stat}\
         <text x=\"{SITE_ICON_X}\" y=\"522\" font-family=\"Geist\" font-weight=\"500\" font-size=\"{SITE_TAGLINE_SIZE}\" fill=\"{SITE_INK}\" fill-opacity=\"0.92\">{tagline}</text>\
         </svg>",
        band_h = h - SITE_BANNER,
        hatch = hatch(w, SITE_BANNER, SITE_HATCH),
        rim_r = SITE_ICON_RADIUS + 4.0,
        stat = stat.unwrap_or_default(),
        tagline = attr(&tagline),
    )
}

fn board_girl_uri() -> &'static str {
    static URI: OnceLock<String> = OnceLock::new();
    URI.get_or_init(|| {
        let Some(icon) = decode(SITE_ICON) else { return String::new() };
        let mut img = icon.to_rgba8();
        img.pixels_mut().for_each(|p| p.0[3] = (f32::from(p.0[3]) * BOARD_GIRL_OPACITY).round() as u8);
        data_uri(&DynamicImage::ImageRgba8(img), ImageFormat::Png).unwrap_or_default()
    })
}

fn lines_of(f: &'static ttf_parser::Face<'static>, text: &str, size: f32, room: f32, max: usize) -> Vec<String> {
    let text = flat(text);
    if text.is_empty() || max == 0 {
        return Vec::new();
    }
    let mut lines = about::wrap(f, &text, size, room);
    if lines.len() > max {
        let last = lines[max - 1..].join(" ");
        lines.truncate(max - 1);
        let cut = ellipsize(f, &format!("{last}…"), size, room);
        lines.push(if cut.ends_with('…') { cut } else { format!("{}…", cut.trim_end_matches('…')) });
    }
    lines
}

fn bury_uri(seed: &str) -> String {
    data_uri(&DynamicImage::ImageRgba8(face(seed)), ImageFormat::Png).unwrap_or_default()
}

pub(crate) struct BoardArt {
    pub(crate) card: BoardCard,
    pub(crate) pictures: Vec<Option<Vec<u8>>>,
    pub(crate) host: String,
}

fn board_tile(art: &BoardArt, i: usize, recent: &Recent, color: &str) -> String {
    let card = &art.card;
    let (x, y, w) = (BOARD_X + i as f32 * BOARD_TILE_STEP, BOARD_TILE_Y, BOARD_TILE_W);
    let picture = art
        .pictures
        .get(i)
        .and_then(|p| p.as_deref())
        .and_then(decode)
        .and_then(|img| data_uri(&img.resize_to_fill(w as u32, BOARD_THUMB_H as u32, FilterType::Triangle), ImageFormat::Jpeg));
    let top = match picture {
        Some(uri) => format!(
            "<image x=\"{x}\" y=\"{y}\" width=\"{w}\" height=\"{BOARD_THUMB_H}\" preserveAspectRatio=\"xMidYMid slice\" xlink:href=\"{uri}\"/>\
             <rect x=\"{bx}\" y=\"{by}\" width=\"52\" height=\"26\" fill=\"{SITE_INK}\"/>\
             <text x=\"{tx}\" y=\"{ty}\" text-anchor=\"middle\" font-family=\"Geist\" font-weight=\"700\" font-size=\"16\" fill=\"{color}\">IMG</text>",
            bx = x + w - 62.0,
            by = y + 10.0,
            tx = x + w - 36.0,
            ty = y + 29.0,
        ),
        None => format!(
            "<g clip-path=\"url(#tile{i})\">\
             <rect x=\"{x}\" y=\"{y}\" width=\"{w}\" height=\"{BOARD_THUMB_H}\" fill=\"{stripe}\"/>\
             <path transform=\"translate({x} {y})\" d=\"{hatch}\" fill=\"#000000\" fill-opacity=\"0.10\"/>\
             <image x=\"{bx}\" y=\"{by}\" width=\"{BOARD_BURY}\" height=\"{BOARD_BURY}\" image-rendering=\"optimizeSpeed\" xlink:href=\"{uri}\"/>\
             </g>",
            stripe = css(stripe_rgb((card.hue + BOARD_TILE_HUES[i % BOARD_TILE_HUES.len()]).rem_euclid(360))),
            hatch = hatch(w, BOARD_THUMB_H, BOARD_HATCH),
            bx = x + w / 2.0 - BOARD_BURY / 2.0,
            by = y + 14.0,
            uri = bury_uri(&recent.bury_seed(&card.slug)),
        ),
    };
    let subject: String = lines_of(font(), &recent.subject, 22.0, w - 28.0, 2)
        .iter()
        .enumerate()
        .map(|(j, line)| {
            format!(
                "<text x=\"{tx}\" y=\"{ty}\" font-family=\"Geist\" font-weight=\"700\" font-size=\"22\" fill=\"#ffffff\">{line}</text>",
                tx = x + 14.0,
                ty = y + 132.0 + j as f32 * 25.0,
                line = attr(line),
            )
        })
        .collect();
    format!(
        "<clipPath id=\"tile{i}\"><rect x=\"{x}\" y=\"{y}\" width=\"{w}\" height=\"{BOARD_THUMB_H}\"/></clipPath>\
         <rect x=\"{x}\" y=\"{y}\" width=\"{w}\" height=\"{BOARD_TILE_H}\" fill=\"{BOARD_TILE_FILL}\"/>\
         {top}{subject}\
         <text x=\"{tx}\" y=\"{ry}\" font-family=\"Geist\" font-weight=\"500\" font-size=\"18\" fill=\"{color}\">{replies}</text>",
        tx = x + 14.0,
        ry = y + 181.0,
        replies = counted(recent.replies, "reply", "replies"),
    )
}

fn board_empty(card: &BoardCard, color: &str) -> String {
    let (x, y, w) = (BOARD_X, BOARD_TILE_Y, BOARD_STAT_ROOM);
    let empty = counted(0, "thread", "threads") + " · " + &counted(card.posts, "post", "posts");
    format!(
        "<rect x=\"{x}\" y=\"{y}\" width=\"{w}\" height=\"{BOARD_TILE_H}\" fill=\"{BOARD_TILE_FILL}\"/>\
         <rect x=\"{sx}\" y=\"{sy}\" width=\"{sw}\" height=\"{sh}\" fill=\"none\" stroke=\"{color}\" stroke-width=\"2\" stroke-dasharray=\"12 8\"/>\
         <image x=\"{bx}\" y=\"{by}\" width=\"{BOARD_BURY}\" height=\"{BOARD_BURY}\" image-rendering=\"optimizeSpeed\" xlink:href=\"{uri}\"/>\
         <text x=\"230\" y=\"{ny}\" font-family=\"Geist\" font-weight=\"700\" font-size=\"44\" fill=\"#ffffff\">No threads yet</text>\
         <text x=\"230\" y=\"{fy}\" font-family=\"Geist\" font-weight=\"500\" font-size=\"28\" fill=\"{BOARD_MUTED}\">Start the first one in {name}</text>\
         <rect x=\"230\" y=\"{py}\" width=\"{pw}\" height=\"34\" fill=\"{color}\"/>\
         <text x=\"246\" y=\"{pty}\" font-family=\"Geist\" font-weight=\"700\" font-size=\"21\" fill=\"{SITE_INK}\">{empty}</text>",
        sx = x + 0.5,
        sy = y + 0.5,
        sw = w - 1.0,
        sh = BOARD_TILE_H - 1.0,
        bx = x + 20.0,
        by = y + 28.0,
        uri = bury_uri(&format!("/{}/", card.slug)),
        ny = y + 84.0,
        fy = y + 128.0,
        name = attr(&ellipsize(medium(), &card.name(), 28.0, 520.0)),
        py = y + 142.0,
        pw = width_in(font(), &empty, 21.0) + 32.0,
        pty = y + 166.0,
        empty = attr(&empty),
    )
}

pub(crate) fn board_svg(art: &BoardArt) -> String {
    let w = WIDTH as f32;
    let h = HEIGHT as f32;
    let card = &art.card;
    let color = css(stripe_rgb(card.hue));
    let name = card.name();
    let mut size: f32 = if card.slug.len() > 6 {
        110.0
    } else if card.slug.len() > 4 {
        132.0
    } else {
        150.0
    };
    let spacing = |size: f32| -size * 0.03;
    let wide = |text: &str, size: f32| width_in(font(), text, size) + spacing(size) * (text.chars().count().saturating_sub(1)) as f32;
    let room = BOARD_NAME_ROOM - BOARD_NAME_PAD * 2.0;
    while size > BOARD_NAME_MIN && wide(&name, size) > room {
        size -= 4.0;
    }
    let shown = if wide(&name, size) > room { ellipsize(font(), &name, size, room) } else { name.clone() };
    let box_h = (size * 1.1).round();
    let box_w = (wide(&shown, size) + BOARD_NAME_PAD * 2.0).round();
    let about_top = BOARD_NAME_Y + box_h + 50.0;
    let fits = (((BOARD_ABOUT_LAST - about_top) / BOARD_ABOUT_LINE).floor() + 1.0).max(0.0) as usize;
    let about: String = lines_of(font(), &card.description, BOARD_ABOUT_SIZE, BOARD_ABOUT_ROOM, fits.min(2))
        .iter()
        .enumerate()
        .map(|(i, line)| {
            format!(
                "<text x=\"{BOARD_X}\" y=\"{y}\" font-family=\"Geist\" font-weight=\"700\" font-size=\"{BOARD_ABOUT_SIZE}\" letter-spacing=\"-0.5\" fill=\"{SITE_INK}\">{line}</text>",
                y = about_top + i as f32 * BOARD_ABOUT_LINE,
                line = attr(line),
            )
        })
        .collect();
    let stats = ellipsize(font(), &card.stats(), BOARD_STAT_SIZE, BOARD_STAT_ROOM - 44.0);
    let tiles: String = if card.recent.is_empty() {
        board_empty(card, &color)
    } else {
        card.recent.iter().take(BOARD_TILES).enumerate().map(|(i, r)| board_tile(art, i, r, &color)).collect()
    };
    let host = ellipsize(medium(), &format!("{}/board/{}", art.host, card.slug), 20.0, 600.0);
    format!(
        "<svg xmlns=\"http://www.w3.org/2000/svg\" xmlns:xlink=\"http://www.w3.org/1999/xlink\" width=\"{w}\" height=\"{h}\" viewBox=\"0 0 {w} {h}\">\
         <defs>\
         <clipPath id=\"banner\"><rect x=\"0\" y=\"0\" width=\"{w}\" height=\"{BOARD_BANNER}\"/></clipPath>\
         <clipPath id=\"square\"><rect x=\"1048\" y=\"32\" width=\"120\" height=\"120\" rx=\"21\"/></clipPath>\
         </defs>\
         <rect width=\"{w}\" height=\"{h}\" fill=\"{SITE_INK}\"/>\
         <rect width=\"{w}\" height=\"{BOARD_BANNER}\" fill=\"{color}\"/>\
         <path d=\"{hatch}\" clip-path=\"url(#banner)\" fill=\"#000000\" fill-opacity=\"0.10\"/>\
         <image x=\"780\" y=\"-40\" width=\"480\" height=\"480\" clip-path=\"url(#banner)\" xlink:href=\"{girl}\"/>\
         <rect x=\"800\" y=\"0\" width=\"400\" height=\"{BOARD_BANNER}\" fill=\"{wash}\" fill-opacity=\"{BOARD_WASH_OPACITY}\"/>\
         <rect x=\"1042\" y=\"26\" width=\"132\" height=\"132\" rx=\"26\" fill=\"#ffffff\"/>\
         <rect x=\"1048\" y=\"32\" width=\"120\" height=\"120\" rx=\"21\" fill=\"{SITE_INK}\"/>\
         <image x=\"1048\" y=\"32\" width=\"120\" height=\"120\" clip-path=\"url(#square)\" xlink:href=\"{icon}\"/>\
         <rect x=\"{BOARD_X}\" y=\"{BOARD_NAME_Y}\" width=\"{box_w}\" height=\"{box_h}\" fill=\"{SITE_INK}\"/>\
         <text x=\"{name_x}\" y=\"{name_y}\" font-family=\"Geist\" font-weight=\"700\" font-size=\"{size}\" letter-spacing=\"{ls}\" fill=\"{color}\">{shown}</text>\
         {about}\
         <rect x=\"{BOARD_X}\" y=\"298\" width=\"{stat_w}\" height=\"46\" fill=\"{SITE_INK}\"/>\
         <text x=\"62\" y=\"331\" font-family=\"Geist\" font-weight=\"700\" font-size=\"{BOARD_STAT_SIZE}\" fill=\"{color}\">{stats_text}</text>\
         <text x=\"{BOARD_X}\" y=\"394\" font-family=\"Geist\" font-weight=\"700\" font-size=\"20\" letter-spacing=\"1.5\" fill=\"{color}\">RECENT THREADS</text>\
         <text x=\"1160\" y=\"394\" text-anchor=\"end\" font-family=\"Geist\" font-weight=\"500\" font-size=\"20\" fill=\"{BOARD_MUTED}\">{host}</text>\
         {tiles}\
         </svg>",
        hatch = hatch(w, BOARD_BANNER, BOARD_HATCH),
        girl = board_girl_uri(),
        wash = css(tint_rgb(card.hue)),
        icon = site_icon_uri(),
        name_x = BOARD_X + BOARD_NAME_PAD,
        name_y = BOARD_NAME_Y + (size * 0.86).round(),
        ls = spacing(size),
        shown = attr(&shown),
        stat_w = (width_in(font(), &stats, BOARD_STAT_SIZE).max(stats.replace(" · ", "  ·  ").chars().count() as f32 * BOARD_STAT_CHAR) + 44.0).min(BOARD_STAT_ROOM).round(),
        stats_text = attr(&stats),
        host = attr(&host),
    )
}

pub(crate) fn render_board(art: &BoardArt) -> Result<RgbImage, String> {
    pixels(&board_svg(art))
}

pub(crate) struct AboutArt {
    pub(crate) icon: Option<Vec<u8>>,
    pub(crate) name: String,
}

pub(crate) fn about_svg(art: &AboutArt) -> String {
    let w = WIDTH as f32;
    let h = HEIGHT as f32;
    let fill = css(ABOUT_FILL);
    let outer = ABOUT_PFP / 2.0;
    let inner = outer - ABOUT_PFP_BORDER;
    let side = inner * 2.0;
    let (cx, cy) = (w / 2.0, ABOUT_PFP_Y);
    let (ix, iy) = (cx - inner, cy - inner);
    let (icon_uri, pixelated) = match art.icon.as_deref().and_then(decode) {
        Some(img) => (data_uri(&img.resize_to_fill(side as u32, side as u32, FilterType::Lanczos3), ImageFormat::Png), false),
        None => (data_uri(&DynamicImage::ImageRgba8(face(&art.name)), ImageFormat::Png), true),
    };
    let rendering = if pixelated { " image-rendering=\"optimizeSpeed\"" } else { "" };
    let icon = icon_uri
        .map(|uri| format!("<image x=\"{ix}\" y=\"{iy}\" width=\"{side}\" height=\"{side}\" preserveAspectRatio=\"xMidYMid slice\" clip-path=\"url(#pfp)\"{rendering} xlink:href=\"{uri}\"/>"))
        .unwrap_or_default();
    let (name, size) = fit(&art.name, w - PAD * 2.0, ABOUT_NAME_SIZE, ABOUT_NAME_MIN);
    let fade_top = h * (1.0 - ABOUT_FADE);
    format!(
        "<svg xmlns=\"http://www.w3.org/2000/svg\" xmlns:xlink=\"http://www.w3.org/1999/xlink\" width=\"{w}\" height=\"{h}\" viewBox=\"0 0 {w} {h}\">\
         <defs>\
         <linearGradient id=\"fade\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"1\"><stop offset=\"0\" stop-color=\"#000000\" stop-opacity=\"0\"/><stop offset=\"1\" stop-color=\"#000000\" stop-opacity=\"{ABOUT_FADE_OPACITY}\"/></linearGradient>\
         <clipPath id=\"pfp\"><circle cx=\"{cx}\" cy=\"{cy}\" r=\"{inner}\"/></clipPath>\
         </defs>\
         <rect width=\"{w}\" height=\"{h}\" fill=\"{fill}\"/>\
         <rect y=\"{fade_top}\" width=\"{w}\" height=\"{fade_height}\" fill=\"url(#fade)\"/>\
         <circle cx=\"{cx}\" cy=\"{cy}\" r=\"{outer}\" fill=\"{fill}\"/>\
         {icon}\
         <text x=\"{cx}\" y=\"{name_y}\" text-anchor=\"middle\" font-family=\"Geist\" font-weight=\"700\" font-size=\"{size}\" fill=\"#ffffff\">{name}</text>\
         </svg>",
        fade_height = h - fade_top,
        name_y = h - ABOUT_NAME_BOTTOM,
        name = attr(&name),
    )
}

pub(crate) fn render_about(art: &AboutArt) -> Result<RgbImage, String> {
    pixels(&about_svg(art))
}

fn options() -> &'static usvg::Options<'static> {
    static OPTIONS: OnceLock<usvg::Options<'static>> = OnceLock::new();
    OPTIONS.get_or_init(|| {
        let mut opt = usvg::Options { font_family: "Geist".to_owned(), ..usvg::Options::default() };
        opt.fontdb_mut().load_font_data(GEIST_BOLD.to_vec());
        opt.fontdb_mut().load_font_data(GEIST_SEMIBOLD.to_vec());
        opt.fontdb_mut().load_font_data(GEIST_MEDIUM.to_vec());
        opt
    })
}

pub(crate) fn render_site(live: Option<&Live>) -> Result<RgbImage, String> {
    pixels(&site_svg(live))
}

pub(crate) fn render_group(art: &GroupArt) -> Result<RgbImage, String> {
    pixels(&group_svg(art))
}

fn pixels(svg: &str) -> Result<RgbImage, String> {
    let tree = usvg::Tree::from_str(svg, options()).map_err(|e| e.to_string())?;
    let mut pixmap = tiny_skia::Pixmap::new(WIDTH, HEIGHT).ok_or("no pixmap")?;
    resvg::render(&tree, tiny_skia::Transform::default(), &mut pixmap.as_mut());
    let rgba = RgbaImage::from_raw(WIDTH, HEIGHT, pixmap.take_demultiplied()).ok_or("bad pixmap")?;
    Ok(DynamicImage::ImageRgba8(rgba).to_rgb8())
}

#[derive(Clone, Debug)]
pub(crate) struct Card {
    pub(crate) bytes: Arc<Vec<u8>>,
    pub(crate) mime: &'static str,
}

fn png_of(img: &RgbImage) -> Result<Vec<u8>, String> {
    let mut out = Vec::new();
    img.write_with_encoder(PngEncoder::new_with_quality(&mut out, CompressionType::Best, PngFilter::Adaptive)).map_err(|e| e.to_string())?;
    Ok(out)
}

fn jpeg_of(img: &RgbImage, quality: u8) -> Result<Vec<u8>, String> {
    let mut out = Vec::new();
    JpegEncoder::new_with_quality(&mut out, quality).encode_image(img).map_err(|e| e.to_string())?;
    Ok(out)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Format {
    Png,
    Jpeg,
}

impl Format {
    fn ext(self) -> &'static str {
        match self {
            Format::Png => "png",
            Format::Jpeg => "jpg",
        }
    }

    fn mime(self) -> &'static str {
        match self {
            Format::Png => "image/png",
            Format::Jpeg => "image/jpeg",
        }
    }
}

pub(crate) fn encode(img: &RgbImage, want: Format) -> Result<Card, String> {
    if want == Format::Png {
        return Ok(Card { bytes: Arc::new(png_of(img)?), mime: Format::Png.mime() });
    }
    let mut best = jpeg_of(img, JPEG_QUALITY[0])?;
    for &quality in &JPEG_QUALITY[1..] {
        if best.len() <= CARD_BYTES {
            break;
        }
        let jpeg = jpeg_of(img, quality)?;
        if jpeg.len() < best.len() {
            best = jpeg;
        }
    }
    Ok(Card { bytes: Arc::new(best), mime: Format::Jpeg.mime() })
}

struct Held {
    at: Instant,
    key: String,
    card: Card,
}

#[derive(Default)]
struct Store {
    fresh: HashMap<String, Held>,
    last: HashMap<String, Held>,
}

fn store() -> &'static Mutex<Store> {
    static STORE: OnceLock<Mutex<Store>> = OnceLock::new();
    STORE.get_or_init(|| Mutex::new(Store::default()))
}

fn make_room(map: &mut HashMap<String, Held>) {
    while map.len() >= KEPT_CARDS {
        let Some(oldest) = map.iter().filter(|(k, _)| k.as_str() != SITE_STAND).min_by_key(|(_, h)| h.at).map(|(k, _)| k.clone()) else { break };
        map.remove(&oldest);
    }
}

fn recall(key: &str) -> Option<Card> {
    let store = store().lock().ok()?;
    store.fresh.get(key).filter(|h| h.at.elapsed() < KEEP_FOR).map(|h| h.card.clone())
}

fn last_good(stand: &str) -> Option<(String, Card)> {
    let store = store().lock().ok()?;
    store.last.get(stand).map(|h| (h.key.clone(), h.card.clone()))
}

fn keep(key: String, stand: String, card: Card) {
    let Ok(mut store) = store().lock() else { return };
    store.fresh.retain(|_, h| h.at.elapsed() < KEEP_FOR);
    make_room(&mut store.fresh);
    store.fresh.insert(key.clone(), Held { at: Instant::now(), key: key.clone(), card: card.clone() });
    if !store.last.contains_key(&stand) {
        make_room(&mut store.last);
    }
    store.last.insert(stand, Held { at: Instant::now(), key, card });
}

struct Spot {
    key: String,
    stand: String,
    cache: &'static str,
    format: Format,
    whole: bool,
}

fn asked_version(query: Option<&str>) -> Option<&str> {
    query?.split('&').find_map(|pair| pair.strip_prefix("v="))
}

fn cache_for(query: Option<&str>, version: &str) -> &'static str {
    if asked_version(query) == Some(version) { CURRENT_CACHE } else { IMAGE_CACHE }
}

fn card_out(key: &str, card: &Card, cache: &'static str) -> Response {
    (
        StatusCode::OK,
        [(header::CONTENT_TYPE, HeaderValue::from_static(card.mime)), (header::CACHE_CONTROL, HeaderValue::from_static(cache)), (header::ETAG, crate::media::etag_of(key))],
        card.bytes.to_vec(),
    )
        .into_response()
}

fn kept_card(asked: &HeaderMap, spot: &Spot) -> Option<Response> {
    let etag = crate::media::etag_of(&spot.key);
    if crate::media::already_has(asked, &etag) {
        return Some(crate::media::not_modified(etag, HeaderValue::from_static(spot.cache)));
    }
    recall(&spot.key).map(|card| card_out(&spot.key, &card, spot.cache))
}

fn busy() -> Response {
    (StatusCode::SERVICE_UNAVAILABLE, [(header::CACHE_CONTROL, NO_STORE), (header::RETRY_AFTER, "5")], "busy").into_response()
}

fn stand_in(stand: &str) -> Response {
    match last_good(stand).or_else(|| last_good(SITE_STAND)) {
        Some((key, card)) => card_out(&key, &card, STAND_IN_CACHE),
        None => busy(),
    }
}

struct Turn {
    place: SemaphorePermit<'static>,
    pictures_until: tokio::time::Instant,
}

impl Turn {
    async fn load<T>(&self, picture: impl Future<Output = Option<T>>) -> Option<T> {
        tokio::time::timeout_at(self.pictures_until, picture).await.ok().flatten()
    }
}

async fn turn_for(asked: &HeaderMap, spot: &Spot) -> Result<Turn, Response> {
    if let Some(hit) = kept_card(asked, spot) {
        return Err(hit);
    }
    let Ok(Ok(place)) = tokio::time::timeout(RENDER_WAIT, RENDERING.acquire()).await else {
        return Err(stand_in(&spot.stand));
    };
    match recall(&spot.key) {
        Some(card) => Err(card_out(&spot.key, &card, spot.cache)),
        None => Ok(Turn { place, pictures_until: tokio::time::Instant::now() + PICTURES_WITHIN }),
    }
}

async fn draw<F>(turn: Turn, spot: Spot, make: F) -> Response
where
    F: FnOnce() -> Result<RgbImage, String> + Send + 'static,
{
    if !spot.whole {
        if let Some((_, card)) = last_good(&spot.stand).filter(|(key, _)| *key == spot.key) {
            return card_out(&spot.key, &card, spot.cache);
        }
    }
    let (format, place) = (spot.format, turn.place);
    match tokio::task::spawn_blocking(move || make().and_then(|img| encode(&img, format)).map(|card| (card, place))).await {
        Ok(Ok((card, _place))) if spot.whole => {
            keep(spot.key.clone(), spot.stand.clone(), card.clone());
            card_out(&spot.key, &card, spot.cache)
        }
        Ok(Ok((card, _place))) => card_out(&format!("{}:partial", spot.key), &card, STAND_IN_CACHE),
        Ok(Err(e)) => {
            log::error!("share card {}: {e}", spot.key);
            stand_in(&spot.stand)
        }
        Err(e) => {
            log::error!("share card {}: {e}", spot.key);
            stand_in(&spot.stand)
        }
    }
}

async fn site_card(asked: &HeaderMap, live: Option<Live>, query: Option<&str>) -> Response {
    let version = site_version(live.as_ref());
    let spot = Spot { key: format!("site:{version}.jpg"), stand: SITE_STAND.to_owned(), cache: cache_for(query, &version), format: Format::Jpeg, whole: true };
    let turn = match turn_for(asked, &spot).await {
        Ok(turn) => turn,
        Err(res) => return res,
    };
    draw(turn, spot, move || render_site(live.as_ref())).await
}

async fn site_image(s: &AppState, asked: &HeaderMap, query: Option<&str>) -> Response {
    refresh_live(&s.db);
    site_card(asked, live_now(), query).await
}

fn card_file(file: &str) -> Option<(String, Format)> {
    let (name, format) = match file.strip_suffix(".png") {
        Some(name) => (name, Format::Png),
        None => (file.strip_suffix(".jpg")?, Format::Jpeg),
    };
    let name = name.to_lowercase();
    valid_name(&name).then_some((name, format))
}

async fn group_image(State(s): State<AppState>, asked: HeaderMap, Path(file): Path<String>, RawQuery(query): RawQuery) -> Response {
    let Some((name, format)) = card_file(&file) else { return site_image(&s, &asked, None).await };
    let card = match load_group(&s.db, &name).await {
        Ok(Some(card)) if card.shown() => card,
        Ok(_) => return site_image(&s, &asked, None).await,
        Err(e) => {
            log::warn!("postgres: share card for {name}: {e}");
            return stand_in(SITE_STAND);
        }
    };
    let name = card.name.clone();
    let version = card.version();
    let mut spot = Spot {
        key: format!("group:{name}:{version}.{}", format.ext()),
        stand: format!("group:{name}:{:?}:{:?}", card.icon, card.banner),
        cache: cache_for(query.as_deref(), &version),
        format,
        whole: true,
    };
    let turn = match turn_for(&asked, &spot).await {
        Ok(turn) => turn,
        Err(res) => return res,
    };
    let (icon, background) = tokio::join!(
        async { if card.icon.is_some() { turn.load(crate::group_mod::picture_bytes(&s, &name, false)).await } else { None } },
        async { if card.banner.is_some() { turn.load(crate::group_mod::picture_bytes(&s, &name, true)).await } else { None } },
    );
    spot.whole = card.icon.is_some() == icon.is_some() && card.banner.is_some() == background.is_some();
    let art = GroupArt { background, accent: accent_of(&card.color), ink: card.ink(), icon, name: card.title(), members: card.members_words(), about: card.about.clone(), seed: card.name.clone() };
    draw(turn, spot, move || render_group(&art)).await
}

async fn about_image(State(s): State<AppState>, asked: HeaderMap, Path(file): Path<String>, RawQuery(query): RawQuery) -> Response {
    let Some((name, format)) = card_file(&file) else { return site_image(&s, &asked, None).await };
    let p = match profile::load_profile(&s.db, &name).await {
        Ok(Some(p)) => p,
        Ok(None) => return site_image(&s, &asked, None).await,
        Err(e) => {
            log::warn!("postgres: about card for {name}: {e}");
            return stand_in(SITE_STAND);
        }
    };
    let page = match crate::about_blocks::published(&s, &name).await {
        Ok(page) => page,
        Err(e) => {
            log::warn!("about card layout for {name}: {e:?}");
            return stand_in(SITE_STAND);
        }
    };
    if let Some(layout) = page.layout() {
        let version = page_version(&p, &layout);
        let key = format!("about-page:{name}:{version}.{}", format.ext());
        let mut spot = Spot { stand: key.clone(), key, cache: cache_for(query.as_deref(), &version), format, whole: true };
        let turn = match turn_for(&asked, &spot).await {
            Ok(turn) => turn,
            Err(res) => return res,
        };
        let wanted = about::wanted(page.cols, &page.blocks);
        let loads = wanted.iter().copied().map(|id| turn.load(crate::about_blocks::file_bytes(&s, &page, id)).map(move |bytes| Some((id, bytes?))));
        let (files, icon) = tokio::join!(
            futures_util::stream::iter(loads).buffer_unordered(FILES_AT_ONCE).filter_map(std::future::ready).collect::<HashMap<_, _>>(),
            async { if p.avatar.is_some() { turn.load(profile::avatar_bytes(&s, &name)).await } else { None } },
        );
        spot.whole = files.len() == wanted.len() && p.avatar.is_some() == icon.is_some();
        let art = about::PageArt { cols: page.cols, socials: page.socials, blocks: page.blocks, files, icon, name };
        return draw(turn, spot, move || pixels(&about::page_svg(&art))).await;
    }
    let version = about_version(&p);
    let mut spot = Spot { key: format!("about:{name}:{version}.{}", format.ext()), stand: format!("about:{name}:{:?}", p.avatar), cache: cache_for(query.as_deref(), &version), format, whole: true };
    let turn = match turn_for(&asked, &spot).await {
        Ok(turn) => turn,
        Err(res) => return res,
    };
    let icon = if p.avatar.is_some() { turn.load(profile::avatar_bytes(&s, &name)).await } else { None };
    spot.whole = p.avatar.is_some() == icon.is_some();
    let art = AboutArt { icon, name };
    draw(turn, spot, move || render_about(&art)).await
}

fn host_of(origin: &str) -> String {
    origin.split_once("://").map_or(origin, |(_, rest)| rest).trim_end_matches('/').to_owned()
}

async fn board_image(State(s): State<AppState>, asked: HeaderMap, Path(file): Path<String>, RawQuery(query): RawQuery) -> Response {
    let Some((slug, format)) = card_file(&file).and_then(|(name, format)| board_slug(&name).map(|slug| (slug, format))) else {
        return site_image(&s, &asked, None).await;
    };
    let card = match load_board(&s.db, &slug).await {
        Ok(Some(card)) => card,
        Ok(None) => return site_image(&s, &asked, None).await,
        Err(e) => {
            log::warn!("postgres: board card for {slug}: {e}");
            return stand_in(SITE_STAND);
        }
    };
    let version = card.version();
    let mut spot = Spot { key: format!("board:{slug}:{version}.{}", format.ext()), stand: format!("board:{slug}"), cache: cache_for(query.as_deref(), &version), format, whole: true };
    let turn = match turn_for(&asked, &spot).await {
        Ok(turn) => turn,
        Err(res) => return res,
    };
    let pictures = futures_util::future::join_all(card.recent.iter().map(|r| async {
        match r.thumb {
            Some(id) => turn.load(crate::chat_images::card_still(&s, id)).await,
            None => None,
        }
    }))
    .await;
    spot.whole = card.recent.iter().zip(&pictures).all(|(r, p)| r.thumb.is_some() == p.is_some());
    let host = host_of(&profile::origin(profile::public_url(), &asked));
    let art = BoardArt { card, pictures, host };
    draw(turn, spot, move || render_board(&art)).await
}

async fn site_file(State(s): State<AppState>, asked: HeaderMap, RawQuery(query): RawQuery) -> Response {
    site_image(&s, &asked, query.as_deref()).await
}

pub(crate) fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/og/head/", get(head_root))
        .route("/api/og/head/{*rest}", get(head_at))
        .route("/api/og/site.png", get(site_file))
        .route("/api/og/site.jpg", get(site_file))
        .route("/api/og/groups/{file}", get(group_image))
        .route("/api/og/about/{file}", get(about_image))
        .route("/api/og/board/{file}", get(board_image))
        .route("/api/og/threads/{board}/{file}", get(thread::thread_image))
        .route("/api/og/threads/{board}/{slug}/{file}", get(post::post_image))
}

#[cfg(test)]
mod tests {
    use super::*;

    pub(super) static CARDS: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

    #[tokio::test]
    async fn a_card_the_browser_already_has_answers_not_modified() {
        let _cards = CARDS.lock().await;
        let first = site_card(&HeaderMap::new(), None, None).await;
        assert_eq!(first.status(), StatusCode::OK);
        assert_eq!(first.headers()[header::CACHE_CONTROL], IMAGE_CACHE);
        let etag = first.headers()[header::ETAG].clone();
        assert_eq!(etag, crate::media::etag_of(&format!("site:{}.jpg", site_version(None))));
        let mut asked = HeaderMap::new();
        asked.insert(header::IF_NONE_MATCH, etag.clone());
        let again = site_card(&asked, None, None).await;
        assert_eq!(again.status(), StatusCode::NOT_MODIFIED);
        assert_eq!(again.headers()[header::ETAG], etag);
        assert_eq!(again.headers()[header::CACHE_CONTROL], IMAGE_CACHE);
        let body = axum::body::to_bytes(again.into_body(), usize::MAX).await.unwrap();
        assert!(body.is_empty());
        asked.insert(header::IF_NONE_MATCH, HeaderValue::from_static("\"stale\""));
        assert_eq!(site_card(&asked, None, None).await.status(), StatusCode::OK);
    }

    fn group(public: bool) -> GroupCard {
        GroupCard {
            name: "t4t-7236".into(),
            slug: "t4t-7236".into(),
            title: Some("t4t".into()),
            tag: Some(7236),
            color: "#E91E63".into(),
            text_color: None,
            about: String::new(),
            members: 12,
            icon: None,
            banner: None,
            public,
            adult: false,
        }
    }

    #[test]
    fn a_public_group_gets_its_own_card() {
        let head = group_head("https://nodentity.xyz", Some(&group(true)));
        let html = head.html();
        assert!(html.contains("<title>join t4t · nodentity</title>"));
        assert!(html.contains(r#"<meta property="og:title" content="join t4t">"#));
        assert!(html.contains(r#"<meta name="twitter:title" content="join t4t">"#));
        assert!(html.contains(r#"<meta property="og:description" content="12 members">"#));
        assert!(html.contains(r#"<meta name="twitter:description" content="12 members">"#));
        assert!(!html.contains("no account needed"));
        assert!(html.contains(r#"<meta property="og:url" content="https://nodentity.xyz/groups/t4t-7236">"#));
        assert!(html.contains(r#"<link rel="canonical" href="https://nodentity.xyz/groups/t4t-7236">"#));
        assert!(html.contains(r#"<meta property="og:site_name" content="nodentity">"#));
        assert!(html.contains(r#"<meta property="og:type" content="website">"#));
        assert!(html.contains(r#"<meta name="twitter:card" content="summary_large_image">"#));
        assert!(html.contains(r##"<meta name="theme-color" content="#e91e63">"##));
        assert!(html.contains(r#"<meta property="og:image" content="https://nodentity.xyz/api/og/groups/t4t-7236.png?v="#));
        assert!(html.contains(r#"<meta property="og:image:width" content="1200">"#));
        assert_eq!(html.matches("<title>").count(), 1);
    }

    #[test]
    fn the_about_leads_and_the_whole_line_stays_short() {
        let mut g = group(true);
        g.about = "a  place\nfor ".repeat(80);
        let head = group_head("https://x", Some(&g));
        assert!(head.description.chars().count() <= ABOUT_MAX);
        assert!(head.description.starts_with("a place for a place"));
        assert!(head.description.ends_with('…'));
        g.about = "short about".into();
        assert_eq!(group_head("https://x", Some(&g)).description, "short about");
        g.about = " ".into();
        assert_eq!(group_head("https://x", Some(&g)).description, "12 members");
        g.members = 1;
        assert_eq!(group_head("https://x", Some(&g)).description, "1 member");
        g.members = 0;
        assert_eq!(group_head("https://x", Some(&g)).description, "0 members");
    }

    #[test]
    fn a_private_group_leaks_nothing() {
        let mut g = group(false);
        g.about = "secret plans".into();
        g.title = Some("hush".into());
        let head = group_head("https://nodentity.xyz", Some(&g));
        assert_eq!(head, site_head("https://nodentity.xyz"));
        let html = head.html();
        for leak in ["hush", "secret", "t4t", "7236", "e91e63", "members"] {
            assert!(!html.contains(leak), "{leak} leaked");
        }
        let mut adult = group(true);
        adult.adult = true;
        assert_eq!(group_head("https://nodentity.xyz", Some(&adult)), site_head("https://nodentity.xyz"));
        assert_eq!(group_head("https://nodentity.xyz", None), site_head("https://nodentity.xyz"));
    }

    #[test]
    fn the_site_card_invites() {
        let head = site_head("https://nodentity.xyz");
        assert_eq!(head.description, "A less-than-anonymous modern day Mongolian basket weaving forum.");
        assert!(head.html().contains(r#"<meta name="description" content="A less-than-anonymous modern day Mongolian basket weaving forum.">"#));
        let html = head.html();
        assert!(html.contains("<title>nodentity</title>"));
        assert!(html.contains(r#"<meta property="og:url" content="https://nodentity.xyz/">"#));
        assert!(html.contains(r#"<meta property="og:image" content="https://nodentity.xyz/api/og/site.jpg?v="#));
        assert!(html.contains(r#"<meta property="og:image:type" content="image/jpeg">"#));
        assert!(html.contains(r##"<meta name="theme-color" content="#4f8bff">"##));
    }

    #[test]
    fn injected_words_are_escaped() {
        let mut g = group(true);
        g.title = Some(r#""><script>alert(1)</script>"#.into());
        g.about = "[[og httpInclude \"/etc/passwd\"]] {{x}} & 'q' <b>".into();
        g.color = "red\" onload=\"x".into();
        let html = group_head("https://x", Some(&g)).html();
        assert!(!html.contains("<script>"));
        assert!(!html.contains("[["));
        assert!(!html.contains("]]"));
        assert!(!html.contains("{{"));
        assert!(!html.contains("onload"));
        assert!(html.contains("&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;"));
        assert!(html.contains("&#91;&#91;og httpInclude &quot;/etc/passwd&quot;&#93;&#93; &#123;&#123;x&#125;&#125; &amp; &#39;q&#39; &lt;b&gt;"));
        for line in html.lines() {
            assert!(line.starts_with('<') && line.ends_with('>'), "{line}");
            assert_eq!(line.matches('"').count() % 2, 0, "{line}");
        }
        assert_eq!(attr("a\u{7}b"), "a b");
    }

    #[test]
    fn a_renamed_group_card_points_at_its_new_slug() {
        let mut g = group(true);
        g.title = Some("gay".into());
        g.slug = "gay-7236".into();
        let html = group_head("https://nodentity.xyz", Some(&g)).html();
        assert!(html.contains(r#"<meta property="og:title" content="join gay">"#));
        assert!(html.contains(r#"<meta name="twitter:title" content="join gay">"#));
        assert!(html.contains(r#"<meta property="og:url" content="https://nodentity.xyz/groups/gay-7236">"#));
        assert!(html.contains(r#"<link rel="canonical" href="https://nodentity.xyz/groups/gay-7236">"#));
        assert!(html.contains("https://nodentity.xyz/api/og/groups/gay-7236.png?v="));
        assert!(!html.contains("t4t"));
        assert_ne!(g.version(), group(true).version());
    }

    #[test]
    fn a_group_path_names_its_slug_and_the_rest() {
        assert_eq!(group_slug_in("groups/t4t-7236"), Some(("t4t-7236".into(), String::new())));
        assert_eq!(group_slug_in("/groups/T4T-7236/general"), Some(("t4t-7236".into(), "general".into())));
        assert_eq!(group_slug_in("groups/bot"), Some(("bot".into(), String::new())));
        assert_eq!(group_slug_in("groups/%3Cx%3E"), None);
        assert_eq!(group_slug_in("about-me/bob"), None);
        assert_eq!(group_slug_in("groups"), None);
        assert_eq!(moved_url("https://nodentity.xyz", "gay-7236", "", None), "https://nodentity.xyz/groups/gay-7236");
        assert_eq!(moved_url("https://nodentity.xyz", "gay-7236", "general/", Some("manage")), "https://nodentity.xyz/groups/gay-7236/general?manage");
        assert_eq!(moved_url("https://nodentity.xyz", "gay-7236", "", Some("")), "https://nodentity.xyz/groups/gay-7236");
    }

    #[test]
    fn routes_pick_a_group_or_the_site() {
        assert_eq!(route_of("groups/t4t-7236"), Route::Group("t4t-7236".into()));
        assert_eq!(route_of("/groups/T4T-7236/"), Route::Group("t4t-7236".into()));
        assert_eq!(route_of("groups/a/b"), Route::Site);
        assert_eq!(route_of("groups/%3Cx%3E"), Route::Site);
        assert_eq!(route_of("groups/"), Route::Site);
        assert_eq!(route_of(""), Route::Site);
        assert_eq!(route_of("profile/Bob"), Route::About("bob".into()));
        assert_eq!(route_of("about-me/Bob"), Route::About("bob".into()));
        assert_eq!(route_of("/about-me/bob/"), Route::About("bob".into()));
        assert_eq!(route_of("about-me/bob/x"), Route::Site);
        assert_eq!(route_of("about-me/%3Cx%3E"), Route::Site);
        assert_eq!(route_of("about-me"), Route::Site);
    }

    fn profile(bio: &str) -> Profile {
        Profile { name: "bob".into(), bio: bio.into(), avatar: Some(1), verified: true, oauth_verified: false, has_page: false, joined: None, socials: Default::default(), rev: 0 }
    }

    #[test]
    fn an_about_card_is_the_picture_alone() {
        let h = about_head("https://x", &profile("making beats"), None);
        assert_eq!(h.title, "bob · about · nodentity");
        assert_eq!(h.url, "https://x/profile/bob");
        assert!(h.image.starts_with("https://x/api/og/about/bob.jpg?v="));
        assert!(h.sized && h.image_only);
        let html = h.html();
        for gone in ["og:title", "og:description", "og:site_name", "og:image:alt", "twitter:title", "twitter:description", "name=\"description\"", "making beats", "theme-color"] {
            assert!(!html.contains(gone), "{gone} in {html}");
        }
        for kept in [
            "<title>bob · about · nodentity</title>",
            r#"<link rel="canonical" href="https://x/profile/bob">"#,
            r#"<meta property="og:type" content="website">"#,
            r#"<meta property="og:url" content="https://x/profile/bob">"#,
            r#"<meta property="og:image" content="https://x/api/og/about/bob.jpg?v="#,
            r#"<meta property="og:image:width" content="1200">"#,
            r#"<meta property="og:image:height" content="630">"#,
            r#"<meta name="twitter:card" content="summary_large_image">"#,
            r#"<meta name="twitter:image" content="https://x/api/og/about/bob.jpg?v="#,
        ] {
            assert!(html.contains(kept), "{kept} not in {html}");
        }
    }

    #[test]
    fn a_published_layout_gets_its_own_image_version() {
        let p = profile("");
        let empty = about_head("https://x", &p, None);
        let laid = about_head("https://x", &p, Some("[16,[{\"kind\":\"text\"}]]"));
        let edited = about_head("https://x", &p, Some("[16,[{\"kind\":\"image\"}]]"));
        assert!(laid.image.starts_with("https://x/api/og/about/bob.jpg?v="));
        assert_ne!(laid.image, empty.image);
        assert_ne!(laid.image, edited.image);
        let mut avatar = profile("");
        avatar.avatar = Some(3);
        assert_ne!(about_head("https://x", &avatar, Some("[16,[{\"kind\":\"text\"}]]")).image, laid.image);
        let html = laid.html();
        assert!(laid.image_only && !html.contains("og:title") && !html.contains("og:description"));
        assert!(html.contains(r#"<meta name="twitter:card" content="summary_large_image">"#));
    }

    fn block(kind: &str, col: i64, row: i64, w: i64, h: i64) -> crate::about_blocks::Block {
        crate::about_blocks::Block { kind: kind.into(), col, row, w, h, fill: "none".into(), align: "left".into(), ..Default::default() }
    }

    fn page_art(blocks: Vec<crate::about_blocks::Block>, files: HashMap<i64, Vec<u8>>, icon: Option<Vec<u8>>) -> about::PageArt {
        about::PageArt { cols: 16, blocks, files, icon, name: "bob".into(), socials: vec!["twitch".into()] }
    }

    #[test]
    fn the_grid_spans_the_card_width() {
        let wide = about::rect_of(&block("text", 1, 1, 16, 2), 16);
        assert_eq!((wide.x, wide.y), (24.0, 24.0));
        assert!((wide.x + wide.w - 1176.0).abs() < 0.01);
        let half = about::rect_of(&block("text", 9, 3, 8, 1), 16);
        assert!((half.x + half.w - 1176.0).abs() < 0.01);
        assert!((half.w - (1152.0 - 8.0) / 2.0).abs() < 0.01);
        let tight = about::rect_of(&block("text", 1, 1, 1, 1), 32);
        assert!((tight.w - (1152.0 - 31.0 * 4.0) / 32.0).abs() < 0.01);
        assert!(!about::seen(&block("text", 1, 40, 4, 2), 16));
        assert!(about::seen(&block("text", 1, 1, 4, 2), 16));
    }

    #[test]
    fn only_seen_pictures_are_fetched() {
        let mut pic = block("image", 1, 1, 4, 4);
        pic.file = 5;
        let mut far = block("image", 1, 60, 4, 4);
        far.file = 6;
        let mut clip = block("image", 5, 1, 4, 4);
        clip.file = 7;
        clip.video = true;
        let mut bg = block("text", 9, 1, 4, 2);
        bg.fill = "image".into();
        bg.bg = 8;
        let mut twin = block("image", 1, 5, 16, 3);
        twin.file = 5;
        let mut more = block("image", 1, 8, 4, 3);
        more.file = 9;
        assert_eq!(about::wanted(16, &[pic, far, clip, bg, twin, more]), vec![5, 8, 9]);
    }

    #[test]
    fn markdown_reads_as_plain_lines() {
        assert_eq!(about::plain("**hi** [my site](https://x.y) ~~no~~"), "hi my site no");
        assert_eq!(about::plain("a [b"), "a [b");
        assert_eq!(about::plain("[mercury](https://x.y/Mercury_(planet)) and [b](https://x.y/(c) (d)"), "mercury and b (d)");
        let lines = about::wrap(medium(), "one two three four five six seven", 14.0, 80.0);
        assert!(lines.len() > 1);
        assert!(lines.iter().all(|l| width_in(medium(), l, 14.0) <= 80.0));
        assert_eq!(about::wrap(medium(), "", 14.0, 80.0), vec![String::new()]);
    }

    #[test]
    fn the_page_card_draws_the_layout_and_the_strip() {
        let mut pic = block("image", 1, 1, 8, 6);
        pic.file = 1;
        let mut card = block("text", 9, 1, 8, 4);
        card.fill = "card".into();
        card.md = "### hi\na few words about you.".into();
        let links = block("socials", 9, 5, 4, 2);
        let files = HashMap::from([(1, solid_png([200, 40, 40], 64))]);
        let art = page_art(vec![pic, card, links], files, Some(solid_png([40, 200, 40], 64)));
        let svg = about::page_svg(&art);
        assert!(svg.contains(">hi</text>") && svg.contains(">a few words about you.</text>") && svg.contains(">twitch</text>"));
        assert!(!svg.contains("nodentity.xyz"));
        assert!(svg.contains("font-size=\"44\"") && svg.contains(">bob</text>"));
        let img = pixels(&svg).unwrap();
        assert_eq!(img.dimensions(), (WIDTH, HEIGHT));
        assert_eq!(img.get_pixel(200, 150).0, [200, 40, 40]);
        let r = about::rect_of(&block("text", 9, 1, 8, 4), 16);
        assert_eq!(img.get_pixel((r.x + r.w - 6.0) as u32, (r.y + r.h - 6.0) as u32).0, [0x18, 0x1b, 0x22]);
        assert_eq!(img.get_pixel(76, 554).0, [40, 200, 40]);
        assert_eq!(img.get_pixel(76, 554 - 34).0, [0x0f, 0x11, 0x15]);
        let foot = img.get_pixel(600, HEIGHT - 2).0;
        assert!(foot[0] < 8 && foot[2] < 10, "{foot:?}");
        let empty = about::page_svg(&page_art(vec![block("text", 1, 1, 4, 2)], HashMap::new(), None));
        assert!(pixels(&empty).is_ok());
    }

    #[test]
    fn a_narrow_text_keeps_room_for_its_words_beside_a_wide_padding() {
        let drawn = |w: i64, pad: i64| {
            let mut card = block("text", 1, 1, w, 4);
            card.fill = "card".into();
            card.pad = Some(pad);
            card.md = "fine".into();
            about::page_svg(&page_art(vec![card], HashMap::new(), None))
        };
        let wide = about::rect_of(&block("text", 1, 1, 1, 4), 16).w;
        assert!(drawn(1, 48).contains(&format!("<text x=\"{}\"", 24.0 + (wide - 28.0) / 2.0)));
        assert!(drawn(1, 48).contains(">fine</text>"));
        assert!(drawn(1, 12).contains("<text x=\"36\""));
        assert!(drawn(4, 48).contains("<text x=\"72\""));
    }

    #[test]
    fn a_page_card_survives_broken_pictures_and_odd_colors() {
        let mut pic = block("image", 1, 1, 8, 6);
        pic.file = 1;
        let mut accent = block("heading", 9, 1, 8, 2);
        accent.fill = "accent".into();
        accent.accent = "#c43b5c".into();
        accent.title = "<b>hey</b>".into();
        let mut odd = block("text", 9, 3, 8, 4);
        odd.fill = "card".into();
        odd.paint = "red; background:url(x)".into();
        odd.ink = "#ffffff80".into();
        odd.md = "odd".into();
        let files = HashMap::from([(1, b"not a picture".to_vec())]);
        let svg = about::page_svg(&page_art(vec![pic, accent, odd, block("socials", 9, 10, 8, 1)], files, Some(vec![0xff, 0xd8])));
        assert!(svg.contains("&lt;b&gt;hey&lt;/b&gt;") && !svg.contains("<b>hey"));
        assert!(!svg.contains("url(x)"));
        assert!(svg.contains("fill-opacity=\"0.5019608\"") || svg.contains("fill-opacity=\"0.50"));
        assert!(pixels(&svg).is_ok());
    }

    #[test]
    fn every_other_card_keeps_its_words() {
        let mut g = group(true);
        g.about = "girls only".into();
        let heads = [site_head("https://x"), group_head("https://x", Some(&g)), group_head("https://x", None)];
        for head in heads {
            assert!(!head.image_only);
            let html = head.html();
            for kept in ["<title>", "name=\"description\"", "og:site_name", "og:title", "og:description", "twitter:title", "twitter:description", "og:image", "twitter:image"] {
                assert!(html.contains(kept), "{kept} not in {html}");
            }
        }
    }

    #[test]
    fn the_about_image_hash_follows_the_pictures() {
        let p = profile("");
        let base = about_head("https://x", &p, None).image;
        assert_eq!(base.split("?v=").nth(1), Some(about_version(&p).as_str()));
        let mut bio = profile("");
        bio.bio = "new status".into();
        assert_eq!(about_head("https://x", &bio, None).image, base);
        let mut avatar = profile("");
        avatar.avatar = Some(7);
        assert_ne!(about_head("https://x", &avatar, None).image, base);
    }

    fn solid_png(rgb: [u8; 3], side: u32) -> Vec<u8> {
        let img = image::RgbImage::from_pixel(side, side, image::Rgb(rgb));
        let mut out = Cursor::new(Vec::new());
        DynamicImage::ImageRgb8(img).write_to(&mut out, ImageFormat::Png).unwrap();
        out.into_inner()
    }

    fn drawn(art: &AboutArt) -> image::RgbImage {
        let img = render_about(art).unwrap();
        assert_eq!(img.dimensions(), (WIDTH, HEIGHT));
        img
    }

    #[test]
    fn the_about_image_is_the_face_and_the_name() {
        let img = drawn(&AboutArt { icon: Some(solid_png([40, 200, 40], 64)), name: "bob".into() });
        assert_eq!(img.get_pixel(20, 20).0, ABOUT_FILL);
        assert_eq!(img.get_pixel(WIDTH / 2, ABOUT_PFP_Y as u32).0, [40, 200, 40]);
        let ring = (ABOUT_PFP_Y - ABOUT_PFP / 2.0 + ABOUT_PFP_BORDER / 2.0) as u32;
        assert_eq!(img.get_pixel(WIDTH / 2, ring).0, ABOUT_FILL);
        let svg = about_svg(&AboutArt { icon: None, name: "bob".into() });
        assert!(svg.contains(">bob</text>") && svg.contains("text-anchor=\"middle\"") && svg.contains("font-size=\"64\""));
        assert!(!svg.contains("nodentity.xyz"));
    }

    #[test]
    fn the_about_image_falls_back_to_the_dark_page_and_the_face() {
        let img = drawn(&AboutArt { icon: None, name: "bob".into() });
        assert_eq!(img.get_pixel(20, 20).0, ABOUT_FILL);
        assert_eq!(img.get_pixel(WIDTH - 20, 200).0, ABOUT_FILL);
        let middle = img.get_pixel(WIDTH / 2, ABOUT_PFP_Y as u32).0;
        assert_ne!(middle, ABOUT_FILL);
        let broken = drawn(&AboutArt { icon: Some(vec![0xff, 0xd8, 0xff]), name: "bob".into() });
        assert_eq!(broken, img);
    }

    #[test]
    fn the_face_matches_the_frontend() {
        assert_eq!(face_hash("t4t"), 2760723411);
        assert_eq!(face_hash("billy"), 1108376575);
        assert_eq!(face_hash("nodentity"), 3980344361);
        assert_eq!(FACE_MAP.len(), (FACE_SIDE * FACE_SIDE) as usize);
        assert!(FACE_MAP.bytes().all(|b| (b'0'..=b'6').contains(&b)));
        let img = face("T4T ");
        assert_eq!(img.dimensions(), (FACE_SIDE, FACE_SIDE));
        assert_eq!(img, face("t4t"));
    }

    #[test]
    fn a_long_name_shrinks_then_cuts() {
        let (short, size) = fit("t4t", 800.0, 88.0, 48.0);
        assert_eq!((short.as_str(), size), ("t4t", 88.0));
        let (cut, size) = fit(&"w".repeat(80), 800.0, 88.0, 48.0);
        assert_eq!(size, 48.0);
        assert!(cut.ends_with('…'));
        assert!(text_width(&cut, size) <= 800.0);
    }


    #[test]
    fn a_group_without_a_title_drops_its_tag_suffix() {
        let mut g = group(true);
        g.title = None;
        assert_eq!(group_head("https://x", Some(&g)).og_title, "join t4t");
        g.title = Some("  ".into());
        assert_eq!(group_head("https://x", Some(&g)).title, "join t4t · nodentity");
        g.tag = None;
        assert_eq!(group_head("https://x", Some(&g)).og_title, "join t4t-7236");
        g.name = "lofi-beat".into();
        g.tag = Some(7236);
        assert_eq!(group_head("https://x", Some(&g)).og_title, "join lofi-beat");
    }

    #[test]
    fn the_auto_ink_meets_aa() {
        for hex in ["#5865f2", "#e91e63", "#ffeb3b", "#00e5ff", "#000000", "#ffffff", "#777777", "#4f8bff", "#22c55e"] {
            let fill = rgb_of(hex);
            let ink = ink_on(fill);
            assert!(contrast(fill, ink) >= 4.5, "{hex}");
            let other = if ink == [0xff; 3] { [0x00; 3] } else { [0xff; 3] };
            assert!(contrast(fill, ink) >= contrast(fill, other), "{hex}");
        }
        assert_eq!(ink_on(rgb_of("#ffeb3b")), [0x00; 3]);
        assert_eq!(ink_on(rgb_of("#5865f2")), [0xff; 3]);
        assert!((contrast([0xff; 3], [0x00; 3]) - 21.0).abs() < 1e-9);
    }

    #[test]
    fn a_group_without_a_color_takes_the_site_accent() {
        assert_eq!(accent_of(""), SITE_ACCENT);
        assert_eq!(accent_of("blue"), SITE_ACCENT);
        assert_eq!(accent_of("#5865F2"), [0x58, 0x65, 0xf2]);
        let mut g = group(true);
        let colored = group_head("https://x", Some(&g)).image;
        g.color = String::new();
        assert_ne!(group_head("https://x", Some(&g)).image, colored);
        assert_eq!(group_head("https://x", Some(&g)).theme, None);
    }

    #[test]
    fn the_text_color_is_in_the_image_hash_but_not_the_head() {
        let mut g = group(true);
        let auto = group_head("https://x", Some(&g));
        g.text_color = Some("#000000".into());
        let black = group_head("https://x", Some(&g));
        assert_ne!(black.image, auto.image);
        assert_eq!((black.og_title.as_str(), black.description.as_str(), black.theme.as_deref()), (auto.og_title.as_str(), auto.description.as_str(), auto.theme.as_deref()));
        g.text_color = Some("#FFEB3B".into());
        let yellow = group_head("https://x", Some(&g)).image;
        assert_ne!(yellow, black.image);
        g.text_color = Some("#ffeb3b".into());
        assert_eq!(group_head("https://x", Some(&g)).image, yellow);
        g.text_color = Some("nope".into());
        assert_eq!(group_head("https://x", Some(&g)).image, auto.image);
        assert_eq!(g.ink(), None);
        g.about = "new words".into();
        assert_ne!(group_head("https://x", Some(&g)).image, auto.image);
        g.about = "  ".into();
        assert_eq!(group_head("https://x", Some(&g)).image, auto.image);
    }

    fn t4t_art() -> GroupArt {
        GroupArt {
            background: None,
            accent: rgb_of("#5865f2"),
            ink: None,
            icon: None,
            seed: "t4t-7236".into(),
            name: "t4t".into(),
            members: "2 members".into(),
            about: "trans for trans, be nice".into(),
        }
    }

    #[test]
    fn the_secondary_color_paints_every_word_on_the_primary_panel() {
        let auto = group_svg(&t4t_art());
        assert!(auto.contains(r##"<rect width="1200" height="630" fill="#5865f2"/>"##));
        assert!(auto.contains(r##"font-weight="700" font-size="80" fill="#ffffff">t4t</text>"##));
        assert!(auto.contains(r##"fill="#ffffff" fill-opacity="0.75">2 members</text>"##));
        assert!(auto.contains(r##"fill="#ffffff" fill-opacity="0.75">trans for trans, be nice</text>"##));
        let yellow = GroupArt { accent: rgb_of("#ffeb3b"), ..t4t_art() };
        let svg = group_svg(&yellow);
        assert!(svg.contains(r##"fill="#000000">t4t</text>"##));
        assert!(svg.contains(r##"fill="#000000" fill-opacity="0.75">2 members</text>"##));
        let inked = GroupArt { ink: Some(rgb_of("#ff6bcb")), ..yellow };
        let svg = group_svg(&inked);
        assert!(svg.contains(r##"fill="#ff6bcb">t4t</text>"##));
        assert!(svg.contains(r##"fill="#ff6bcb" fill-opacity="0.75">2 members</text>"##));
        assert!(svg.contains(r##"fill="#ff6bcb" fill-opacity="0.75">trans for trans, be nice</text>"##));
        assert!(svg.contains(r##"rx="36" fill="#ffeb3b"/>"##));
        assert!(render_group(&inked).is_ok());
    }

    #[test]
    fn the_group_card_is_banner_icon_name_members_and_about_only() {
        let art = GroupArt { name: "<t4t> & co".into(), ..t4t_art() };
        let svg = group_svg(&art);
        assert!(svg.contains("&lt;t4t&gt; &amp; co"));
        assert!(svg.contains(">2 members<"));
        assert!(svg.contains(">trans for trans, be nice<"));
        for gone in ["join now", "inb4", "nodentity.xyz", "linearGradient", "filter", "#789922", "no account needed"] {
            assert!(!svg.contains(gone), "{gone}");
        }
        let img = render_group(&art).expect("renders");
        assert_eq!((img.width(), img.height()), (WIDTH, HEIGHT));
        let broken = GroupArt { background: Some(b"nope".to_vec()), icon: Some(vec![0xff, 0xd8]), ..art };
        assert!(render_group(&broken).is_ok());
        let quiet = GroupArt { about: "  ".into(), ..t4t_art() };
        assert!(!group_svg(&quiet).contains("font-weight=\"500\""));
    }

    #[test]
    fn long_names_and_abouts_end_in_an_ellipsis_inside_the_card() {
        let art = GroupArt { name: "w".repeat(60), about: "a very long about line ".repeat(12), members: "1284 members".into(), ..t4t_art() };
        let svg = group_svg(&art);
        let tree = usvg::Tree::from_str(&svg, options()).unwrap();
        let mut texts = Vec::new();
        collect_text(tree.root(), &mut texts);
        let name = texts.iter().find(|t| t.0.starts_with('w')).expect("name laid out");
        assert!(name.0.ends_with('…'));
        let about = texts.iter().find(|t| t.0.starts_with("a very")).expect("about laid out");
        assert!(about.0.ends_with('…'));
        let right = WIDTH as f32 - CARD_INSET;
        let members_x = right - width_in(semibold(), "1284 members", CARD_MEMBERS_SIZE);
        assert!(CARD_TEXT_X + width_in(font(), &name.0, CARD_NAME_SIZE) <= members_x - CARD_PERSON - CARD_PERSON_GAP - CARD_ROW_GAP);
        assert!(CARD_INSET + width_in(medium(), &about.0, CARD_ABOUT_SIZE) <= right);
        assert_eq!(ellipsize(font(), "t4t", CARD_NAME_SIZE, 1000.0), "t4t");
        assert_eq!(ellipsize(font(), "t4t", CARD_NAME_SIZE, 1.0), "");
    }

    #[test]
    fn each_line_of_the_group_card_uses_its_own_geist_weight() {
        let svg = group_svg(&t4t_art());
        let tree = usvg::Tree::from_str(&svg, options()).unwrap();
        let mut texts = Vec::new();
        collect_text(tree.root(), &mut texts);
        for (words, weight) in [("t4t", 700), ("2 members", 600), ("trans for trans, be nice", 500)] {
            let query = usvg::fontdb::Query { families: &[usvg::fontdb::Family::Name("Geist")], weight: usvg::fontdb::Weight(weight), ..Default::default() };
            let id = options().fontdb.query(&query).expect("weight is loaded");
            assert_eq!(options().fontdb.face(id).unwrap().weight, usvg::fontdb::Weight(weight));
            let text = texts.iter().find(|t| t.0 == words).expect("laid out");
            assert!(!text.1.is_empty());
            assert!(text.1.iter().all(|f| *f == id), "{words} fell back from geist {weight}");
        }
    }

    #[test]
    fn the_banner_shows_as_is_above_a_flat_primary_panel() {
        let mut red = image::RgbImage::new(64, 32);
        red.pixels_mut().for_each(|p| p.0 = [0xe4, 0x03, 0x03]);
        let mut bytes = Cursor::new(Vec::new());
        DynamicImage::ImageRgb8(red).write_to(&mut bytes, ImageFormat::Png).unwrap();
        let art = GroupArt { background: Some(bytes.into_inner()), about: String::new(), ..t4t_art() };
        let img = render_group(&art).unwrap();
        let near = |a: [u8; 3], b: [u8; 3]| a.iter().zip(b).all(|(x, y)| x.abs_diff(y) <= 6);
        for (x, y) in [(600, 40), (1100, 300), (20, 20)] {
            assert!(near(img.get_pixel(x, y).0, [0xe4, 0x03, 0x03]), "banner at {x},{y}: {:?}", img.get_pixel(x, y).0);
        }
        for (x, y) in [(600, 600), (1180, 360), (20, 620), (CARD_INSET as u32 + 4, 300)] {
            assert!(near(img.get_pixel(x, y).0, [0x58, 0x65, 0xf2]), "panel at {x},{y}: {:?}", img.get_pixel(x, y).0);
        }
    }

    fn collect_text(group: &usvg::Group, out: &mut Vec<(String, Vec<usvg::fontdb::ID>)>) {
        for node in group.children() {
            match node {
                usvg::Node::Group(g) => collect_text(g, out),
                usvg::Node::Text(t) => {
                    let fonts = t.layouted().iter().flat_map(|s| s.positioned_glyphs.iter().map(|g| g.font)).collect();
                    let words = t.chunks().iter().map(|c| c.text().to_owned()).collect::<String>();
                    out.push((words, fonts));
                }
                _ => {}
            }
        }
    }

    fn ai_board() -> BoardCard {
        let thread = |num: i64, subject: &str, replies: i64, thumb: Option<uuid::Uuid>| Recent { num, subject: subject.into(), replies, thumb, poster: None };
        BoardCard {
            slug: "ai".into(),
            description: "prompts, models and slop".into(),
            category: "tech".into(),
            hue: 110,
            threads: 214,
            posts: 3912,
            recent: vec![
                thread(901, "new slop ai prompt jsut dropped", 128, Some(uuid::Uuid::from_u128(7))),
                thread(877, "which model for 4k context rp", 46, None),
                thread(812, "my agent deleted its own repo", 312, None),
                thread(790, "local llama on a 3060 thread", 77, None),
            ],
        }
    }

    fn craft_board() -> BoardCard {
        BoardCard { slug: "craft".into(), description: "knots, weaves and baskets".into(), category: "hobby".into(), hue: 45, threads: 0, posts: 0, recent: Vec::new() }
    }

    fn board_art(card: BoardCard) -> BoardArt {
        let pictures = card.recent.iter().map(|r| r.thumb.map(|_| photo(640, 480))).collect();
        BoardArt { card, pictures, host: "nodentity.xyz".into() }
    }

    pub(super) const ODD: &str = "odd \u{fffe} signs \u{ffff} here";

    #[test]
    fn a_board_whose_newest_thread_holds_odd_signs_is_drawn() {
        let mut board = ai_board();
        board.recent[0].subject = ODD.into();
        render_board(&board_art(board)).unwrap();
    }

    #[test]
    fn any_sign_there_is_can_stand_on_a_card() {
        let all: String = (0..=u32::from(char::MAX)).filter_map(char::from_u32).collect();
        let svg = format!("<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"1\" height=\"1\"><desc>{}</desc></svg>", attr(&all));
        assert_eq!(usvg::Tree::from_str(&svg, options()).map(|_| ()).map_err(|e| e.to_string()), Ok(()));
        assert_eq!(attr("a\u{fffe}b\u{ffff}c\u{fffd}"), "a b c\u{fffd}");
    }

    #[test]
    fn a_busy_board_gets_its_name_counts_and_recent_threads() {
        let head = board_head("https://nodentity.xyz", Some(&ai_board()));
        assert_eq!(head.og_title, "/ai/ on nodentity");
        assert_eq!(head.description, "prompts, models and slop · tech · 214 threads, 3,912 posts. Latest: “new slop ai prompt jsut dropped”");
        assert_eq!(head.url, "https://nodentity.xyz/board/ai");
        assert!(head.image.starts_with("https://nodentity.xyz/api/og/board/ai.jpg?v="));
        assert_eq!(head.theme.as_deref(), Some(css(stripe_rgb(110)).as_str()));
        let html = head.html();
        assert!(html.contains(r#"<meta property="og:image:type" content="image/jpeg">"#));
        assert!(html.contains(r#"<meta property="og:title" content="/ai/ on nodentity">"#));
        let mut more = ai_board();
        more.recent[1].replies += 1;
        assert_ne!(board_head("https://x", Some(&more)).image, board_head("https://x", Some(&ai_board())).image);
        let svg = board_svg(&board_art(ai_board()));
        for shown in [">/ai/</text>", ">prompts, models and slop</text>", ">tech · 214 threads · 3,912 posts</text>", ">RECENT THREADS</text>", ">nodentity.xyz/board/ai</text>", ">128 replies</text>", ">IMG</text>"] {
            assert!(svg.contains(shown), "{shown}");
        }
        assert_eq!(svg.matches("height=\"190\" fill=\"#1a1e26\"").count(), 4);
        assert!(!svg.contains("No threads yet"));
        let img = render_board(&board_art(ai_board())).unwrap();
        assert_eq!(img.dimensions(), (WIDTH, HEIGHT));
        assert_eq!(img.get_pixel(20, 620).0, rgb_of(SITE_INK));
        assert_eq!(img.get_pixel(1044, 90).0, [255, 255, 255]);
        let mut odd = ai_board();
        odd.slug = "w".repeat(32);
        odd.description = "a very long description that keeps going ".repeat(8);
        odd.recent[0].subject = "x".repeat(200);
        let svg = board_svg(&board_art(odd));
        assert!(svg.matches('…').count() >= 3);
        assert!(pixels(&svg).is_ok());
    }

    #[test]
    fn an_empty_board_says_it_has_no_threads_yet() {
        let head = board_head("https://x", Some(&craft_board()));
        assert_eq!(head.og_title, "/craft/ on nodentity (new board)");
        assert_eq!(head.description, "knots, weaves and baskets · hobby · no threads yet, be the first to post.");
        assert!(head.image.starts_with("https://x/api/og/board/craft.png?v="));
        let svg = board_svg(&board_art(craft_board()));
        for shown in [">/craft/</text>", ">hobby · 0 threads · 0 posts</text>", ">No threads yet</text>", ">Start the first one in /craft/</text>", ">0 threads · 0 posts</text>"] {
            assert!(svg.contains(shown), "{shown}");
        }
        assert!(!svg.contains("replies") && !svg.contains(">IMG<"));
        assert!(render_board(&board_art(craft_board())).is_ok());
        let bare = BoardCard { description: String::new(), category: String::new(), ..craft_board() };
        assert_eq!(board_head("https://x", Some(&bare)).description, "no threads yet, be the first to post.");
        assert!(board_svg(&board_art(bare)).contains(">0 threads · 0 posts</text>"));
    }

    #[test]
    fn a_private_or_hidden_board_leaks_nothing() {
        assert_eq!(board_head("https://nodentity.xyz", None), site_head("https://nodentity.xyz"));
        let html = board_head("https://nodentity.xyz", None).html();
        for leak in ["/ai/", "board/", "prompts", "tech", "214"] {
            assert!(!html.contains(leak), "{leak} leaked");
        }
        assert_eq!(route_of("board/ai"), Route::Board("ai".into()));
        assert_eq!(route_of("/board/AI/"), Route::Board("ai".into()));
        assert_eq!(route_of("board/ai/new-slop-n0c1rs"), Route::Thread("ai".into(), "new-slop-n0c1rs".into()));
        assert_eq!(route_of("board/a-b"), Route::Site);
        assert_eq!(route_of("board/%3Cx%3E"), Route::Site);
        assert_eq!(route_of("board"), Route::Site);
        assert_eq!(board_slug(&"a".repeat(33)), None);
    }

    #[test]
    fn an_anonymous_thread_never_shows_its_posters_bury() {
        let card = ai_board();
        let anon = &card.recent[1];
        assert_eq!(anon.bury_seed("ai"), "ai/877");
        let svg = board_svg(&board_art(card.clone()));
        assert!(svg.contains(&bury_uri("ai/877")));
        let mut named = card.clone();
        named.recent[1].poster = Some("bob".into());
        let svg_named = board_svg(&board_art(named));
        assert!(svg_named.contains(&bury_uri("bob")) && !svg_named.contains(&bury_uri("ai/877")));
        assert!(!svg.contains(&bury_uri("bob")));
        let mut fallen = card;
        fallen.recent[0].thumb = Some(uuid::Uuid::from_u128(9));
        let art = BoardArt { pictures: vec![Some(b"nope".to_vec()), None, None, None], ..board_art(fallen) };
        assert!(board_svg(&art).contains(&bury_uri("ai/901")));
    }

    fn sample_live() -> Live {
        Live { threads: 279, boards: SITE_BOARDS.iter().map(|(slug, hue)| Stripe { slug: (*slug).into(), hue: *hue }).collect() }
    }

    fn card_of(bytes: Vec<u8>) -> Card {
        Card { bytes: Arc::new(bytes), mime: "image/jpeg" }
    }

    #[test]
    fn the_site_card_shows_every_board_and_the_live_numbers() {
        let quiet = site_svg(None);
        assert!(quiet.contains(">nodentity</text>") && quiet.contains(&format!(">{SITE_DESCRIPTION}</text>")));
        assert!(!quiet.contains("threads") && !quiet.contains("online") && !quiet.contains("no account"));
        assert_eq!(quiet.matches("<image ").count(), SITE_BOARDS.len() + 1);
        let svg = site_svg(Some(&sample_live()));
        assert!(svg.contains(">8 boards · 279 threads</text>"), "{svg}");
        assert!(svg.contains(">/anime/</text>") && svg.contains(&css(stripe_rgb(330))) && svg.contains(&girl_uri(330).unwrap()));
        assert!(svg.contains("xlink:href=\"data:image/png;base64,iVBOR"));
        let one = Live { threads: 1, boards: vec![Stripe { slug: "x".into(), hue: 10 }] };
        let svg = site_svg(Some(&one));
        assert!(svg.contains(">1 board · 1 thread</text>") && svg.contains(">/x/</text>") && !svg.contains(">/meta/</text>"));
        let many = Live { threads: 0, boards: (0..20).map(|i| Stripe { slug: format!("b{i}"), hue: i * 18 }).collect() };
        assert_eq!(site_svg(Some(&many)).matches("height=\"340\" fill=\"#").count(), SITE_MAX_STRIPES);
        let empty = Live { threads: 0, boards: Vec::new() };
        assert!(site_svg(Some(&empty)).contains(">/meta/</text>"));
    }

    #[test]
    fn the_site_card_draws_the_band_and_the_icon() {
        let img = render_site(Some(&sample_live())).unwrap();
        assert_eq!(img.get_pixel(1100, 600).0, rgb_of(SITE_BAND));
        assert_eq!(img.get_pixel((SITE_ICON_X - SITE_ICON_RIM / 2.0) as u32, 330).0, [255, 255, 255]);
        let tree = usvg::Tree::from_str(&site_svg(Some(&sample_live())), options()).unwrap();
        let mut texts = Vec::new();
        collect_text(tree.root(), &mut texts);
        assert!(texts.iter().all(|(_, fonts)| !fonts.is_empty()));
    }

    #[test]
    fn numbers_get_commas_and_stripes_follow_the_board_hue() {
        assert_eq!(grouped(0), "0");
        assert_eq!(grouped(999), "999");
        assert_eq!(grouped(1000), "1,000");
        assert_eq!(grouped(1234567), "1,234,567");
        assert_eq!(stripe_rgb(0), [228, 68, 68]);
        assert_ne!(stripe_rgb(210), stripe_rgb(330));
    }

    #[test]
    fn the_site_image_url_follows_the_live_numbers() {
        let none = site_head_with("https://x", None);
        let live = site_head_with("https://x", Some(&sample_live()));
        assert_ne!(none.image, live.image);
        let mut more = sample_live();
        more.threads += 1;
        assert_ne!(site_head_with("https://x", Some(&more)).image, live.image);
        assert_eq!(site_head_with("https://x", Some(&sample_live())).image, live.image);
        assert!(live.image.starts_with("https://x/api/og/site.jpg?v="));
        assert_eq!((live.title.as_str(), live.description.as_str(), live.theme.as_deref()), (SITE, SITE_DESCRIPTION, Some(SITE_THEME)));
        assert!(live.html().contains(r##"<meta name="theme-color" content="#4f8bff">"##));
    }

    #[tokio::test]
    async fn only_the_current_version_is_cached_for_a_year() {
        let _cards = CARDS.lock().await;
        let live = Some(sample_live());
        let v = site_version(live.as_ref());
        let fresh = site_card(&HeaderMap::new(), live.clone(), Some(&format!("v={v}"))).await;
        assert_eq!(fresh.status(), StatusCode::OK);
        assert_eq!(fresh.headers()[header::CACHE_CONTROL], CURRENT_CACHE);
        let stale = site_card(&HeaderMap::new(), live.clone(), Some("v=000000000000")).await;
        assert_eq!(stale.headers()[header::CACHE_CONTROL], IMAGE_CACHE);
        let bare = site_card(&HeaderMap::new(), live.clone(), None).await;
        assert_eq!(bare.headers()[header::CACHE_CONTROL], IMAGE_CACHE);
        let mut asked = HeaderMap::new();
        asked.insert(header::IF_NONE_MATCH, fresh.headers()[header::ETAG].clone());
        let again = site_card(&asked, live, Some(&format!("x=1&v={v}"))).await;
        assert_eq!(again.status(), StatusCode::NOT_MODIFIED);
        assert_eq!(again.headers()[header::CACHE_CONTROL], CURRENT_CACHE);
        assert_eq!(cache_for(Some("v=abc"), "abc"), CURRENT_CACHE);
        assert_eq!(cache_for(Some("v=abcd"), "abc"), IMAGE_CACHE);
        assert_eq!(cache_for(Some("vv=abc"), "abc"), IMAGE_CACHE);
        assert_eq!(cache_for(None, "abc"), IMAGE_CACHE);
        for cache in [CURRENT_CACHE, IMAGE_CACHE, STAND_IN_CACHE] {
            assert!(!cache.contains("immutable") && !cache.contains("31536000"), "{cache}");
        }
        let mime = fresh.headers()[header::CONTENT_TYPE].to_str().unwrap().to_owned();
        let body = axum::body::to_bytes(fresh.into_body(), usize::MAX).await.unwrap();
        assert!(body.len() <= CARD_BYTES, "{}", body.len());
        assert_eq!(mime, if body.starts_with(&[0xff, 0xd8]) { "image/jpeg" } else { "image/png" });
    }

    #[test]
    fn a_busy_card_falls_back_to_its_last_good_copy_then_the_site() {
        let _cards = CARDS.blocking_lock();
        keep("group:fallback-test:v1".into(), "group:fallback-test:None:None".into(), card_of(vec![1, 2, 3]));
        let res = stand_in("group:fallback-test:None:None");
        assert_eq!(res.status(), StatusCode::OK);
        assert_eq!(res.headers()[header::CACHE_CONTROL], STAND_IN_CACHE);
        assert_eq!(res.headers()[header::ETAG], crate::media::etag_of("group:fallback-test:v1"));
        keep("site:fallback-test".into(), SITE_STAND.into(), card_of(vec![9]));
        let other = stand_in("group:never-drawn:None:None");
        assert_eq!(other.status(), StatusCode::OK);
        assert_eq!(other.headers()[header::CACHE_CONTROL], STAND_IN_CACHE);
    }

    fn spot(key: &str, stand: &str, whole: bool) -> Spot {
        Spot { key: key.into(), stand: stand.into(), cache: CURRENT_CACHE, format: Format::Png, whole }
    }

    async fn taken(spot: Spot, make: fn() -> Result<RgbImage, String>) -> Response {
        match turn_for(&HeaderMap::new(), &spot).await {
            Ok(turn) => draw(turn, spot, make).await,
            Err(res) => res,
        }
    }

    #[tokio::test]
    async fn a_card_missing_a_picture_is_short_lived_and_never_kept() {
        let _cards = CARDS.lock().await;
        let res = taken(spot("about:partial-test:v1.png", "about:partial-test:Some(1)", false), || render_about(&AboutArt { icon: None, name: "bob".into() })).await;
        assert_eq!(res.status(), StatusCode::OK);
        assert_eq!(res.headers()[header::CACHE_CONTROL], STAND_IN_CACHE);
        assert_ne!(res.headers()[header::ETAG], crate::media::etag_of("about:partial-test:v1.png"));
        assert!(recall("about:partial-test:v1.png").is_none());
        assert!(last_good("about:partial-test:Some(1)").is_none());
        keep("about:partial-test:v2.png".into(), "about:partial-test:Some(2)".into(), card_of(vec![7]));
        store().lock().unwrap().fresh.remove("about:partial-test:v2.png");
        let whole = taken(spot("about:partial-test:v2.png", "about:partial-test:Some(2)", false), || Err("not drawn".into())).await;
        assert_eq!(whole.headers()[header::CACHE_CONTROL], CURRENT_CACHE);
        assert_eq!(axum::body::to_bytes(whole.into_body(), usize::MAX).await.unwrap().as_ref(), [7]);
    }

    #[tokio::test]
    #[ignore]
    async fn a_name_without_an_account_gets_the_site_card() {
        let s = crate::test_state(crate::auth::tests::test_db().await, crate::shield::Config::from_vars(|_| None)).await;
        let run = std::process::id();
        let real = format!("nsc-real-{run}");
        let bare = format!("nsc-bare-{run}");
        let id = crate::auth::tests::row(&s.db, &real, Some("h")).await;
        let bare_id = crate::auth::tests::row(&s.db, &bare, None).await;
        let origin = "https://example.test";
        let body = |res: Response| async move { String::from_utf8(axum::body::to_bytes(res.into_body(), usize::MAX).await.unwrap().to_vec()).unwrap() };
        for name in [format!("nsc-nobody-{run}"), bare.clone()] {
            let head = body(about_card(&s, origin, &name).await).await;
            assert!(head.starts_with(&format!("<title>{SITE}</title>")) && !head.contains(&name), "{name}: {head}");
            let image = about_image(State(s.clone()), HeaderMap::new(), Path(format!("{name}.png")), RawQuery(None)).await;
            let file = image.headers().get(header::ETAG).and_then(|v| v.to_str().ok()).unwrap_or_default().to_owned();
            assert!(!file.contains(&name), "{name}: {file}");
        }
        assert!(body(about_card(&s, origin, &real).await).await.contains(&format!("{real} · about")));
        sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(vec![id, bare_id]).execute(&s.db).await.unwrap();
    }

    #[tokio::test]
    async fn the_live_numbers_load_in_the_background_and_never_stick() {
        let db = sqlx::postgres::PgPoolOptions::new().acquire_timeout(Duration::from_millis(200)).connect_lazy("postgres://nobody@127.0.0.1:1/none").unwrap();
        let at = Instant::now();
        refresh_live(&db);
        assert!(at.elapsed() < Duration::from_millis(50));
        let until = Instant::now() + Duration::from_secs(5);
        while REFRESHING.load(Ordering::Acquire) && Instant::now() < until {
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        assert!(!REFRESHING.load(Ordering::Acquire));
        assert!(live_now().is_none());
        assert!(memo().lock().unwrap().next.is_some_and(|n| n > Instant::now()));
    }

    #[test]
    fn a_png_card_stays_png_even_when_big() {
        let mut rnd = bury::Mulberry::new(3);
        let noise = RgbImage::from_fn(WIDTH, HEIGHT, |_, _| image::Rgb([(rnd.next() * 255.0) as u8, (rnd.next() * 255.0) as u8, (rnd.next() * 255.0) as u8]));
        let card = encode(&noise, Format::Png).unwrap();
        assert!(card.bytes.len() > CARD_BYTES);
        assert_eq!(card.mime, "image/png");
        assert!(card.bytes.starts_with(&[0x89, b'P', b'N', b'G']));
    }

    #[test]
    fn kept_cards_are_bounded() {
        let _cards = CARDS.blocking_lock();
        keep("site:pinned-test".into(), SITE_STAND.into(), card_of(vec![4]));
        for i in 0..(KEPT_CARDS + 10) {
            keep(format!("test:{i}"), format!("stand:{i}"), card_of(vec![1]));
        }
        let store = store().lock().unwrap();
        assert!(store.fresh.len() <= KEPT_CARDS && store.last.len() <= KEPT_CARDS);
        drop(store);
        assert!(recall(&format!("test:{}", KEPT_CARDS + 9)).is_some());
        assert!(last_good(&format!("stand:{}", KEPT_CARDS + 9)).is_some());
        assert!(last_good(SITE_STAND).is_some());
    }

    #[test]
    fn a_join_or_leave_draws_the_exact_count() {
        let mut g = group(true);
        let twelve = g.version();
        g.members = 13;
        assert_ne!(g.version(), twelve);
        assert_eq!(g.members_words(), "13 members");
        g.members = 1;
        assert_eq!(g.members_words(), "1 member");
    }

    #[test]
    fn old_png_links_and_new_jpg_links_name_the_same_card() {
        assert_eq!(card_file("t4t-7236.png"), Some(("t4t-7236".into(), Format::Png)));
        assert_eq!(card_file("T4T-7236.jpg"), Some(("t4t-7236".into(), Format::Jpeg)));
        assert_eq!(card_file("t4t-7236.gif"), None);
        assert_eq!(card_file("..%2F.jpg"), None);
        let mut g = group(true);
        assert!(group_head("https://x", Some(&g)).html().contains(r#"<meta property="og:image:type" content="image/png">"#));
        g.banner = Some(5);
        let html = group_head("https://x", Some(&g)).html();
        assert!(html.contains("/api/og/groups/t4t-7236.jpg?v=") && html.contains(r#"<meta property="og:image:type" content="image/jpeg">"#));
        let mut p = profile("");
        assert!(about_head("https://x", &p, None).image.contains("/bob.jpg?v="));
        p.avatar = None;
        assert!(about_head("https://x", &p, None).image.contains("/bob.png?v="));
        assert!(about_head("https://x", &p, Some("[16,[]]")).image.contains("/bob.jpg?v="));
        assert_eq!(image_type("https://x/a.jpg?v=1"), "image/jpeg");
        assert_eq!(image_type("https://x/a.png?v=1"), "image/png");
    }

    fn photo(w: u32, h: u32) -> Vec<u8> {
        let mut rnd = bury::Mulberry::new(7);
        let img = image::RgbImage::from_fn(w, h, |x, y| {
            let n = (rnd.next() * 40.0) as u8;
            image::Rgb([((x * 255 / w) as u8).saturating_add(n), ((y * 255 / h) as u8).saturating_add(n / 2), (((x + y) * 97 % 255) as u8).saturating_sub(n)])
        });
        let mut out = Cursor::new(Vec::new());
        DynamicImage::ImageRgb8(img).write_to(&mut out, ImageFormat::Jpeg).unwrap();
        out.into_inner()
    }

    fn text_only() -> crate::about_blocks::Block {
        let mut text = block("text", 1, 1, 10, 5);
        text.fill = "card".into();
        text.md = "### hello\nthis is my page".into();
        text
    }

    fn samples() -> Vec<(&'static str, Format, RgbImage)> {
        let mut pic = block("image", 1, 1, 8, 6);
        pic.file = 1;
        let mut text = block("text", 9, 1, 8, 4);
        text.fill = "card".into();
        text.md = "### hi\na few words about you.".into();
        let page = page_art(vec![pic, text, block("socials", 9, 5, 4, 2)], HashMap::from([(1, photo(800, 600))]), Some(photo(256, 256)));
        vec![
            ("site", Format::Jpeg, render_site(Some(&sample_live())).unwrap()),
            ("site-quiet", Format::Jpeg, render_site(None).unwrap()),
            ("group", Format::Png, render_group(&t4t_art()).unwrap()),
            ("group-photo", Format::Jpeg, render_group(&GroupArt { background: Some(photo(1500, 500)), icon: Some(photo(300, 300)), ..t4t_art() }).unwrap()),
            ("group-icon", Format::Jpeg, render_group(&GroupArt { icon: Some(photo(300, 300)), ..t4t_art() }).unwrap()),
            ("about", Format::Jpeg, render_about(&AboutArt { icon: Some(photo(300, 300)), name: "bob".into() }).unwrap()),
            ("about-face", Format::Png, render_about(&AboutArt { icon: None, name: "bob".into() }).unwrap()),
            ("about-page", Format::Jpeg, pixels(&about::page_svg(&page)).unwrap()),
            ("about-page-text", Format::Jpeg, pixels(&about::page_svg(&page_art(vec![text_only()], HashMap::new(), None))).unwrap()),
            ("board", Format::Jpeg, render_board(&board_art(ai_board())).unwrap()),
            ("board-empty", Format::Png, render_board(&board_art(craft_board())).unwrap()),
        ]
    }

    #[test]
    fn every_card_fits_under_150_kb() {
        for (name, want, img) in samples() {
            let card = encode(&img, want).unwrap();
            assert!(card.bytes.len() <= CARD_BYTES, "{name}: {}", card.bytes.len());
            assert_eq!(card.mime, want.mime(), "{name} left its own format");
            let back = image::load_from_memory(&card.bytes).unwrap();
            assert_eq!((back.width(), back.height()), (WIDTH, HEIGHT), "{name}");
            assert_eq!(card.mime == "image/jpeg", card.bytes.starts_with(&[0xff, 0xd8]), "{name}");
        }
    }

    #[test]
    #[ignore]
    fn write_sample_cards() {
        let dir = std::env::var("OG_OUT").expect("set OG_OUT to a directory");
        std::fs::create_dir_all(&dir).unwrap();
        for (name, want, img) in samples() {
            let at = Instant::now();
            let card = encode(&img, want).unwrap();
            let ext = if card.mime == "image/jpeg" { "jpg" } else { "png" };
            std::fs::write(format!("{dir}/{name}.{ext}"), card.bytes.as_slice()).unwrap();
            println!("{name}.{ext} {} bytes, encoded in {:?} (png {}, jpeg85 {})", card.bytes.len(), at.elapsed(), png_of(&img).unwrap().len(), jpeg_of(&img, 85).unwrap().len());
        }
        let at = Instant::now();
        let card = encode(&render_site(Some(&sample_live())).unwrap(), Format::Jpeg).unwrap();
        println!("site drawn and encoded in {:?} ({} bytes)", at.elapsed(), card.bytes.len());
    }

    const PICTURED: [&str; 6] = ["thread", "comment", "group", "about", "about page", "board"];

    struct Shop {
        s: AppState,
        name: String,
        comment: i64,
        board: uuid::Uuid,
        picture: uuid::Uuid,
        reads: Arc<std::sync::atomic::AtomicUsize>,
        silent: Arc<AtomicBool>,
        pace: Arc<Pace>,
    }

    #[derive(Default)]
    struct Pace {
        slow: AtomicBool,
        now: std::sync::atomic::AtomicUsize,
        most: std::sync::atomic::AtomicUsize,
        asked: Mutex<Vec<String>>,
    }

    impl Shop {
        async fn open(tag: &str) -> Shop {
            let mut s = crate::test_state(crate::auth::tests::test_db().await, crate::shield::Config::from_vars(|_| None)).await;
            let (reads, silent) = (Arc::new(std::sync::atomic::AtomicUsize::new(0)), Arc::new(AtomicBool::new(false)));
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            s.s3 = crate::s3::tests::local_store(listener.local_addr().unwrap().port());
            let pace = Arc::new(Pace::default());
            let (told, quiet, file, paced) = (reads.clone(), silent.clone(), photo(300, 300), pace.clone());
            let answer = move |uri: axum::http::Uri| {
                told.fetch_add(1, Ordering::SeqCst);
                let (quiet, file, pace) = (quiet.load(Ordering::SeqCst), file.clone(), paced.clone());
                async move {
                    if quiet {
                        std::future::pending::<()>().await;
                    }
                    if pace.slow.load(Ordering::SeqCst) {
                        let of_the_page = !uri.path().contains("/avatars/");
                        pace.asked.lock().unwrap().push(uri.path().to_owned());
                        if of_the_page {
                            pace.most.fetch_max(pace.now.fetch_add(1, Ordering::SeqCst) + 1, Ordering::SeqCst);
                        }
                        tokio::time::sleep(Duration::from_millis(150)).await;
                        if of_the_page {
                            pace.now.fetch_sub(1, Ordering::SeqCst);
                        }
                    }
                    file
                }
            };
            tokio::spawn(async move { axum::serve(listener, Router::new().fallback(answer)).await });

            let (db, name, picture) = (s.db.clone(), format!("{tag}{}", std::process::id()), crate::boards::fresh_id());
            sqlx::query("INSERT INTO chat_images (id, mime, posted_kind, posted_at, width, height) VALUES ($1, 'image/webp', 'public', now(), 300, 300)").bind(picture).execute(&db).await.unwrap();
            let board: uuid::Uuid = sqlx::query_scalar("INSERT INTO boards (slug, name, hue, slot_cap, bump_limit, post_max, position) VALUES ($1, $1, 96, 10, 10, 100, 78) RETURNING id").bind(&name).fetch_one(&db).await.unwrap();
            let thread: uuid::Uuid = sqlx::query_scalar("INSERT INTO board_threads (board_id, slug, subject, poster_hash, bump_limit, auto_archive, thumb_image_id) VALUES ($1, $2, 'old laptops', '\\x01', 10, true, $3) RETURNING id").bind(board).bind(&name).bind(picture).fetch_one(&db).await.unwrap();
            sqlx::query("INSERT INTO board_anons (thread_id, poster_hash, anon) VALUES ($1, '\\x01', 'a1')").bind(thread).execute(&db).await.unwrap();
            sqlx::query("INSERT INTO board_posts (thread_id, poster_hash, anon, body, is_op, image_id) VALUES ($1, '\\x01', 'a1', 'opening words', true, $2)").bind(thread).bind(picture).execute(&db).await.unwrap();
            let (post, comment): (uuid::Uuid, i64) = sqlx::query_as("INSERT INTO board_posts (thread_id, poster_hash, anon, body) VALUES ($1, '\\x01', 'a1', 'a reply') RETURNING id, public_id").bind(thread).fetch_one(&db).await.unwrap();
            sqlx::query("INSERT INTO board_post_images (post_id, image_id, position) VALUES ($1, $2, 0)").bind(post).bind(picture).execute(&db).await.unwrap();
            sqlx::query("INSERT INTO groups (name, badge, color, public, icon_at, banner_at) VALUES ($1, 'OG', '#5865f2', true, now(), now())").bind(&name).execute(&db).await.unwrap();
            let layout = serde_json::json!({ "cols": 16, "blocks": [{ "id": "a", "kind": "image", "col": 1, "row": 1, "w": 6, "h": 4, "file": 1 }, { "id": "b", "kind": "image", "col": 7, "row": 1, "w": 6, "h": 4, "file": 2 }] });
            for (user, page) in [(format!("{name}-a"), None), (format!("{name}-b"), Some(layout))] {
                let id = crate::auth::tests::row(&db, &user, Some("h")).await;
                sqlx::query("UPDATE users SET avatar_at = now(), about_published = $2 WHERE id = $1").bind(id).bind(page).execute(&db).await.unwrap();
            }
            sqlx::query("INSERT INTO about_files (name, id, kind, mime, bytes) VALUES ($1, 1, 'image', 'image/webp', 1), ($1, 2, 'image', 'image/webp', 1)").bind(format!("{name}-b")).execute(&db).await.unwrap();
            Shop { s, name, comment, board, picture, reads, silent, pace }
        }

        fn reads(&self) -> usize {
            self.reads.load(Ordering::SeqCst)
        }

        async fn card(&self, kind: &str) -> Response {
            let (s, asked, query, name) = (State(self.s.clone()), HeaderMap::new(), RawQuery(None), &self.name);
            match kind {
                "thread" => thread::thread_image(s, asked, Path((name.clone(), format!("{name}.png"))), query).await,
                "comment" => post::post_image(s, asked, Path((name.clone(), name.clone(), format!("{}.png", self.comment))), query).await,
                "group" => group_image(s, asked, Path(format!("{name}.png")), query).await,
                "about" => about_image(s, asked, Path(format!("{name}-a.png")), query).await,
                "about page" => about_image(s, asked, Path(format!("{name}-b.png")), query).await,
                _ => board_image(s, asked, Path(format!("{name}.png")), query).await,
            }
        }

        async fn close(self) {
            let (db, users) = (&self.s.db, vec![format!("{}-a", self.name), format!("{}-b", self.name)]);
            for sql in [
                "DELETE FROM board_post_images WHERE post_id IN (SELECT p.id FROM board_posts p JOIN board_threads t ON t.id = p.thread_id WHERE t.board_id = $1)",
                "DELETE FROM board_posts WHERE thread_id IN (SELECT id FROM board_threads WHERE board_id = $1)",
                "DELETE FROM board_anons WHERE thread_id IN (SELECT id FROM board_threads WHERE board_id = $1)",
                "DELETE FROM board_threads WHERE board_id = $1",
                "DELETE FROM boards WHERE id = $1",
            ] {
                sqlx::query(sql).bind(self.board).execute(db).await.unwrap();
            }
            sqlx::query("DELETE FROM chat_images WHERE id = $1").bind(self.picture).execute(db).await.unwrap();
            sqlx::query("DELETE FROM groups WHERE name = $1").bind(&self.name).execute(db).await.unwrap();
            sqlx::query("DELETE FROM about_files WHERE name = ANY($1)").bind(&users).execute(db).await.unwrap();
            sqlx::query("DELETE FROM users WHERE name = ANY($1)").bind(&users).execute(db).await.unwrap();
        }
    }

    #[tokio::test]
    #[ignore]
    async fn db_a_card_loads_its_pictures_once_it_has_its_place() {
        let _cards = CARDS.lock().await;
        let shop = Shop::open("plc").await;
        let places = RENDERING.acquire_many(2).await.unwrap();
        let waiting = futures_util::future::join_all((0..4).flat_map(|_| PICTURED).map(|kind| shop.card(kind))).await;
        assert_eq!(waiting.len(), 24);
        assert_eq!(shop.reads(), 0, "files read for cards that wait for a place");
        drop(places);
        for kind in PICTURED {
            let before = shop.reads();
            let card = shop.card(kind).await;
            assert_eq!((card.status(), &card.headers()[header::CACHE_CONTROL]), (StatusCode::OK, &HeaderValue::from_static(IMAGE_CACHE)), "{kind}");
            assert!(shop.reads() > before, "{kind}");
        }
        assert_eq!(RENDERING.available_permits(), 2);
        shop.close().await;
    }

    #[tokio::test]
    #[ignore]
    async fn db_a_file_store_that_never_answers_gives_the_places_back() {
        let _cards = CARDS.lock().await;
        let shop = Shop::open("plh").await;
        shop.silent.store(true, Ordering::SeqCst);
        for pair in PICTURED.chunks(2) {
            let asked = Instant::now();
            let cards = futures_util::future::join_all(pair.iter().map(|kind| shop.card(kind))).await;
            assert!(asked.elapsed() < Duration::from_secs(8), "{pair:?} took {:?}", asked.elapsed());
            for (kind, card) in pair.iter().zip(cards) {
                assert_eq!((card.status(), &card.headers()[header::CACHE_CONTROL]), (StatusCode::OK, &HeaderValue::from_static(STAND_IN_CACHE)), "{kind}");
            }
            assert_eq!(RENDERING.available_permits(), 2);
        }
        shop.silent.store(false, Ordering::SeqCst);
        for kind in PICTURED {
            assert_eq!(shop.card(kind).await.headers()[header::CACHE_CONTROL], IMAGE_CACHE, "{kind}");
        }
        shop.close().await;
    }

    #[tokio::test]
    #[ignore]
    async fn db_the_pictures_of_an_about_card_load_side_by_side() {
        let _cards = CARDS.lock().await;
        let shop = Shop::open("pls").await;
        let (page, files) = (format!("{}-b", shop.name), 20);
        let blocks: Vec<_> = (0..files).map(|i| serde_json::json!({ "id": format!("p{i}"), "kind": "image", "col": 1 + i % 8 * 2, "row": 1 + i / 8 * 2, "w": 2, "h": 2, "file": i + 1 })).collect();
        sqlx::query("UPDATE users SET about_published = $2 WHERE name = $1").bind(&page).bind(serde_json::json!({ "cols": 16, "blocks": blocks })).execute(&shop.s.db).await.unwrap();
        sqlx::query("INSERT INTO about_files (name, id, kind, mime, bytes) SELECT $1, n, 'image', 'image/webp', 1 FROM generate_series(3, $2::bigint) n").bind(&page).bind(files).execute(&shop.s.db).await.unwrap();
        let published = crate::about_blocks::published(&shop.s, &page).await.unwrap();
        assert_eq!(about::wanted(published.cols, &published.blocks).len() as i64, files);
        shop.pace.slow.store(true, Ordering::SeqCst);
        let card = shop.card("about page").await;
        let asked = shop.pace.asked.lock().unwrap().clone();
        let most = shop.pace.most.load(Ordering::SeqCst);
        let avatar = asked.iter().position(|path| path.contains("/avatars/"));
        shop.close().await;
        assert_eq!((card.status(), &card.headers()[header::CACHE_CONTROL]), (StatusCode::OK, &HeaderValue::from_static(IMAGE_CACHE)));
        assert_eq!(asked.len() as i64, files + 1);
        assert!((2..=8).contains(&most), "{most} files at one moment");
        assert!(avatar.is_some_and(|at| (at as i64) < files), "the avatar came at {avatar:?}");
    }

    #[tokio::test]
    #[ignore]
    async fn db_the_pictures_of_a_group_card_load_side_by_side() {
        let _cards = CARDS.lock().await;
        let shop = Shop::open("plg").await;
        shop.pace.slow.store(true, Ordering::SeqCst);
        let card = shop.card("group").await;
        let most = shop.pace.most.load(Ordering::SeqCst);
        shop.close().await;
        assert_eq!((card.status(), &card.headers()[header::CACHE_CONTROL]), (StatusCode::OK, &HeaderValue::from_static(IMAGE_CACHE)));
        assert_eq!(most, 2);
    }
}
