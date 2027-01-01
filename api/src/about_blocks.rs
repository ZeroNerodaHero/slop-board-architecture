use std::collections::{HashMap, HashSet};
use std::sync::Arc;

use axum::extract::rejection::JsonRejection;
use axum::extract::{DefaultBodyLimit, Path, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post, put};
use axum::{Json, Router};
use chrono::{DateTime, Utc};
use rand::rngs::OsRng;
use rand::RngCore;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::{PgConnection, PgPool};
use tokio::sync::Semaphore;
use tokio::task::JoinHandle;

use crate::about_files::{about_key, about_keys, ext_of, file_srcs, http_url, measure, BLOCKS_MAX};
use crate::auth::Me;
use crate::chat::clean_text;
use crate::encoding::{holding, Together, TRY_AGAIN};
use crate::finish::while_here;
use crate::s3;
use crate::{ApiError, ApiResult, AppState, Name};

#[cfg(not(test))]
use crate::about_md::render_page;
#[cfg(test)]
use tests::render_page;

pub(crate) const KINDS: [&str; 13] = ["heading", "text", "panel", "image", "gallery", "buttons", "socials", "schedule", "clip", "sound", "stats", "quote", "divider"];
const PHONES: [&str; 3] = ["full", "half", "hide"];
const FILLS: [&str; 4] = ["none", "card", "accent", "image"];
const FONTS: [&str; 4] = ["geist", "mono", "serif", "display"];
const ALIGNS: [&str; 3] = ["left", "center", "right"];
const VALIGNS: [&str; 3] = ["top", "middle", "bottom"];
const PAD_MAX: i64 = 48;
const PAD_DEFAULT: i64 = 12;
pub(crate) const GRID_PRESETS: [(&str, i64); 3] = [("small", 8), ("normal", 16), ("large", 32)];
const SCALE_COLS: i64 = 10;
const SPAN_MIN: i64 = 3;
const SPAN_MAX: i64 = 12;
const OLD_COLS: i64 = 12;
const UNIT_PX: i64 = 66;
const CHARS_PER_CELL: i64 = 9;
pub(crate) const NEW_COLS: i64 = GRID_PRESETS[1].1;
const PHONE_PRESETS: [(&str, i64); 3] = [("small", 1), ("normal", 2), ("large", 3)];
const PHONE_COLS: i64 = PHONE_PRESETS[1].1;
const ROWS_MAX: i64 = 100;
const H_MAX: i64 = 20;
const TITLE_MAX: usize = 80;
const SUB_MAX: usize = 160;
const LABEL_MAX: usize = 40;
const ITEMS_MAX: usize = 12;
const DAYS: usize = 7;
const DAY_MAX: usize = 500;
const MD_MAX: usize = 10_000;
const ID_MAX: usize = 16;
const MAX_DOC: usize = 2 * 1024 * 1024;
const PRESETS: usize = 3;
const DRAWN_AT_ONCE: usize = 2;
const MEASURE_WAIT: std::time::Duration = std::time::Duration::from_millis(300);

static DRAWING: Semaphore = Semaphore::const_new(DRAWN_AT_ONCE);
static DRAWINGS: Together<Option<Arc<Drawn>>> = Together::new();

type Files = HashMap<i64, (String, String)>;
type Sizes = HashMap<i64, Option<(i32, i32)>>;
type FileRow = (i64, String, String, Option<i32>, Option<i32>);
type Slots = Vec<Option<Doc>>;

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub(crate) struct Item {
    pub(crate) file: i64,
    pub(crate) label: String,
    pub(crate) href: String,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub(crate) struct Block {
    pub(crate) id: String,
    pub(crate) kind: String,
    #[serde(skip_serializing)]
    pub(crate) span: i64,
    pub(crate) col: i64,
    pub(crate) row: i64,
    pub(crate) w: i64,
    pub(crate) h: i64,
    pub(crate) phone: String,
    pub(crate) fill: String,
    pub(crate) accent: String,
    pub(crate) paint: String,
    pub(crate) ink: String,
    pub(crate) edge: String,
    pub(crate) tint: String,
    pub(crate) from: String,
    pub(crate) to: String,
    pub(crate) font: String,
    pub(crate) align: String,
    pub(crate) valign: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) pad: Option<i64>,
    pub(crate) href: String,
    pub(crate) title: String,
    pub(crate) sub: String,
    pub(crate) md: String,
    pub(crate) file: i64,
    pub(crate) bg: i64,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub(crate) label: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub(crate) link: String,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub(crate) socials: bool,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub(crate) items: Vec<Item>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub(crate) days: Vec<String>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub(crate) video: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub(crate) struct Doc {
    #[serde(default)]
    pub(crate) cols: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) pcols: Option<i64>,
    #[serde(default)]
    pub(crate) blocks: Vec<Block>,
}

#[derive(Deserialize)]
struct DraftBody {
    blocks: Vec<Block>,
    cols: i64,
    pcols: Option<i64>,
    #[serde(default)]
    stamp: Option<String>,
    #[serde(default)]
    over: Option<Vec<String>>,
}

#[derive(Default)]
struct Turn {
    stamp: Option<String>,
    over: Option<Vec<String>>,
}

#[derive(Debug, PartialEq)]
enum Place {
    Next,
    Stored,
    Moved,
}

#[derive(Debug, Clone, PartialEq)]
struct Version {
    stamp: String,
    age_ms: i64,
    now_ms: i64,
}

enum Saved {
    Done(Box<Loaded>, Stale),
    Moved(Version),
}

#[derive(Debug, Clone, PartialEq)]
struct Page {
    cols: i64,
    pcols: i64,
    blocks: Vec<Block>,
}

pub(crate) fn rows_max(cols: i64) -> i64 {
    ROWS_MAX * cols / SCALE_COLS
}

pub(crate) fn h_max(cols: i64) -> i64 {
    H_MAX * cols / SCALE_COLS
}

fn good_cols(cols: i64) -> bool {
    GRID_PRESETS.iter().any(|(_, n)| *n == cols)
}

fn good_pcols(pcols: i64) -> bool {
    PHONE_PRESETS.iter().any(|(_, n)| *n == pcols)
}

fn doc_pcols(doc: &Doc) -> i64 {
    doc.pcols.filter(|n| good_pcols(*n)).unwrap_or(PHONE_COLS)
}

fn stored_pcols(pcols: i64) -> Option<i64> {
    (pcols != PHONE_COLS).then_some(pcols)
}

#[derive(Serialize)]
struct Shown<'a> {
    #[serde(flatten)]
    block: &'a Block,
    html: String,
}

struct Drawn {
    texts: Vec<String>,
    cut: bool,
}

struct Wants {
    title: bool,
    sub: bool,
    md: bool,
    href: bool,
    button: bool,
    items: bool,
    file: Option<&'static str>,
}

const NOTHING: Wants = Wants { title: false, sub: false, md: false, href: false, button: false, items: false, file: None };

fn wants(kind: &str) -> Wants {
    match kind {
        "heading" => Wants { title: true, sub: true, href: true, ..NOTHING },
        "text" => Wants { md: true, href: true, ..NOTHING },
        "panel" => Wants { title: true, md: true, href: true, button: true, file: Some("image"), ..NOTHING },
        "image" => Wants { title: true, href: true, file: Some("image"), ..NOTHING },
        "gallery" | "buttons" => Wants { items: true, ..NOTHING },
        "socials" | "divider" => Wants { title: true, ..NOTHING },
        "schedule" => Wants { md: true, ..NOTHING },
        "clip" => Wants { title: true, file: Some("video"), ..NOTHING },
        "sound" => Wants { title: true, file: Some("sound"), ..NOTHING },
        "quote" => Wants { md: true, sub: true, ..NOTHING },
        _ => NOTHING,
    }
}

fn default_span(kind: &str) -> i64 {
    match kind {
        "heading" | "gallery" | "divider" => 12,
        "buttons" | "socials" | "schedule" | "sound" | "stats" => 4,
        _ => 6,
    }
}

pub(crate) fn default_rows(kind: &str) -> i64 {
    match kind {
        "panel" | "image" | "gallery" | "schedule" | "clip" => 3,
        "socials" | "sound" | "stats" | "divider" => 1,
        _ => 2,
    }
}

fn text_rows(b: &Block, w: i64, cols: i64) -> i64 {
    let per = usize::try_from((w * CHARS_PER_CELL * SCALE_COLS / cols).max(8)).unwrap_or(8);
    let mut lines = usize::from(b.kind == "panel" && !b.title.trim().is_empty()) + usize::from(b.kind == "schedule");
    let longest = if b.kind == "schedule" {
        b.days.iter().map(|d| d.split_whitespace().collect::<Vec<_>>().join(" ").chars().count()).filter(|n| *n > 0).map(|n| n.div_ceil(per)).max()
    } else {
        None
    };
    if let Some(n) = longest {
        lines += n;
    } else {
        for l in b.md.lines() {
            let n = l.trim().chars().count();
            if n > 0 {
                lines += n.div_ceil(per);
            }
        }
    }
    let px = i64::try_from(lines).unwrap_or(H_MAX * UNIT_PX) * 20 + 28;
    let unit = UNIT_PX * SCALE_COLS;
    (px * cols + unit - 1) / unit
}

fn rows_for(b: &Block, w: i64, cols: i64) -> i64 {
    let d = default_rows(&b.kind);
    if matches!(b.kind.as_str(), "text" | "quote" | "panel" | "schedule") {
        d.max(text_rows(b, w, cols)).min(h_max(cols))
    } else {
        d
    }
}

fn to_ten(x: i64) -> i64 {
    (x * SCALE_COLS * 2 + OLD_COLS) / (OLD_COLS * 2)
}

fn flow(blocks: &[Block]) -> Vec<Block> {
    let mut out = Vec::with_capacity(blocks.len());
    let (mut x, mut row, mut tallest) = (0, 1, 0);
    for b in blocks {
        let span = if b.span <= 0 { default_span(&b.kind) } else { b.span.clamp(SPAN_MIN, SPAN_MAX) };
        if x + span > OLD_COLS {
            row += tallest;
            x = 0;
            tallest = 0;
        }
        let start = to_ten(x);
        let w = (to_ten(x + span) - start).max(1);
        let h = rows_for(b, w, SCALE_COLS);
        out.push(Block { col: start + 1, row, w, h, span: 0, ..b.clone() });
        x += span;
        tallest = tallest.max(h);
    }
    out
}

fn legacy_shape(blocks: &[Block]) -> bool {
    !blocks.is_empty() && blocks.iter().all(|b| b.col == 0 && b.row == 0 && b.w == 0 && b.h == 0)
}

fn scaled(n: i64, to: i64, from: i64) -> i64 {
    (n * to * 2 + from) / (from * 2)
}

fn fit_h(taken: &Taken, col: i64, row: i64, w: i64, want_h: i64, max_r: i64) -> Option<i64> {
    let mut probe = Block { col, row, w, h: 1, ..Block::default() };
    if !taken.free(&probe) {
        return None;
    }
    let cap = want_h.min(max_r - row + 1);
    let mut best = 1;
    for hh in 2..=cap {
        probe.row = row + hh - 1;
        if taken.free(&probe) {
            best = hh;
        } else {
            break;
        }
    }
    Some(best)
}

fn place(r: &mut Block, out: &mut [Block], taken: &mut Taken, to: i64) -> bool {
    let max_r = rows_max(to);
    let start = r.row;
    if start + r.h - 1 <= max_r {
        for rr in start..=max_r - r.h + 1 {
            r.row = rr;
            if taken.free(r) {
                return true;
            }
        }
    }
    for rr in start..=max_r {
        if let Some(hh) = fit_h(taken, r.col, rr, r.w, r.h, max_r) {
            r.row = rr;
            r.h = hh;
            return true;
        }
    }
    let blockers: Vec<usize> = out
        .iter()
        .enumerate()
        .filter(|(_, p)| p.row + p.h - 1 == max_r && p.col < r.col + r.w && r.col < p.col + p.w)
        .map(|(i, _)| i)
        .collect();
    if !blockers.is_empty() && blockers.iter().all(|&i| out[i].h > 1) {
        for i in blockers {
            taken.release(&out[i]);
            out[i].h -= 1;
            taken.take(&out[i]);
        }
        r.row = max_r;
        r.h = 1;
        return true;
    }
    for rr in (1..start).rev() {
        if let Some(hh) = fit_h(taken, r.col, rr, r.w, r.h, max_r) {
            r.row = rr;
            r.h = hh;
            return true;
        }
    }
    for rr in (start..=max_r).chain((1..start).rev()) {
        for cc in 1..=to {
            let mut probe = Block { col: cc, row: rr, w: 1, h: 1, ..Block::default() };
            if taken.free(&probe) {
                let cap_w = r.w.min(to - cc + 1);
                let mut best_w = 1;
                for ww in 2..=cap_w {
                    probe.col = cc + ww - 1;
                    if taken.free(&probe) {
                        best_w = ww;
                    } else {
                        break;
                    }
                }
                let best_h = fit_h(taken, cc, rr, best_w, r.h, max_r).unwrap_or(1);
                r.col = cc;
                r.row = rr;
                r.w = best_w;
                r.h = best_h;
                return true;
            }
        }
    }
    if let Some(i) = out.iter().enumerate().filter(|(_, p)| p.h > 1).max_by_key(|(_, p)| p.h).map(|(i, _)| i) {
        taken.release(&out[i]);
        out[i].h -= 1;
        let freed_row = out[i].row + out[i].h;
        let freed_col = out[i].col;
        let freed_w = r.w.min(out[i].w);
        taken.take(&out[i]);
        r.col = freed_col;
        r.row = freed_row;
        r.w = freed_w;
        r.h = 1;
        return true;
    }
    if let Some(i) = out.iter().enumerate().filter(|(_, p)| p.w > 1).max_by_key(|(_, p)| p.w).map(|(i, _)| i) {
        taken.release(&out[i]);
        out[i].w -= 1;
        let freed_col = out[i].col + out[i].w;
        let freed_row = out[i].row;
        taken.take(&out[i]);
        r.col = freed_col;
        r.row = freed_row;
        r.w = 1;
        r.h = 1;
        return true;
    }
    false
}

fn rescaled(blocks: &[Block], from: i64, to: i64) -> Vec<Block> {
    let mut order: Vec<Block> = blocks.to_vec();
    order.sort_by_key(|b| (b.row, b.col));
    let mut taken = Taken::new(to);
    let mut out = Vec::with_capacity(order.len());
    let max_r = rows_max(to);
    let max_h = h_max(to);
    for b in order {
        let w = scaled(b.w, to, from).clamp(1, to);
        let h = scaled(b.h, to, from).clamp(1, max_h);
        let col = (scaled(b.col - 1, to, from) + 1).clamp(1, to - w + 1);
        let row = (scaled(b.row - 1, to, from) + 1).clamp(1, max_r);
        let mut r = Block { col, row, w, h, ..b };
        if place(&mut r, &mut out, &mut taken, to) {
            taken.take(&r);
            out.push(r);
        }
    }
    out
}

struct Taken {
    cols: i64,
    cells: Vec<bool>,
}

impl Taken {
    fn new(cols: i64) -> Self {
        Self { cols, cells: vec![false; usize::try_from(cols * rows_max(cols)).unwrap_or(1000)] }
    }

    fn at(&self, b: &Block) -> Vec<usize> {
        let cols = self.cols;
        (b.row..b.row + b.h).flat_map(|r| (b.col..b.col + b.w).map(move |c| usize::try_from((r - 1) * cols + (c - 1)).unwrap_or(0))).collect()
    }

    fn free(&self, b: &Block) -> bool {
        self.at(b).into_iter().all(|i| !self.cells[i])
    }

    fn take(&mut self, b: &Block) {
        for i in self.at(b) {
            self.cells[i] = true;
        }
    }

    fn release(&mut self, b: &Block) {
        for i in self.at(b) {
            self.cells[i] = false;
        }
    }
}

fn on_grid(b: &Block, cols: i64) -> bool {
    b.col >= 1 && b.w >= 1 && b.col + b.w - 1 <= cols && b.row >= 1 && b.h >= 1 && b.h <= h_max(cols) && b.row + b.h - 1 <= rows_max(cols)
}

fn settle(blocks: Vec<Block>, cols: i64) -> Vec<Block> {
    let mut taken = Taken::new(cols);
    let mut out: Vec<Block> = Vec::with_capacity(blocks.len());
    let mut used = 0;
    for mut b in blocks {
        b.w = if b.w <= 0 { cols } else { b.w.min(cols) };
        b.h = if b.h <= 0 { default_rows(&b.kind) } else { b.h.min(h_max(cols)) };
        b.col = b.col.clamp(1, cols - b.w + 1);
        b.row = b.row.max(1);
        if !on_grid(&b, cols) || !taken.free(&b) {
            b.row = used + 1;
            b.h = b.h.min(rows_max(cols) - b.row + 1);
            if b.h < 1 {
                continue;
            }
        }
        taken.take(&b);
        used = used.max(b.row + b.h - 1);
        out.push(b);
    }
    out
}

fn default_fill(kind: &str) -> &'static str {
    match kind {
        "heading" => "accent",
        "image" | "gallery" | "buttons" | "divider" | "clip" => "none",
        _ => "card",
    }
}

fn bad(message: impl Into<String>) -> ApiError {
    ApiError::new(StatusCode::BAD_REQUEST, message.into())
}

fn pick(value: &str, allowed: &[&'static str], fallback: &'static str) -> String {
    allowed.iter().find(|a| **a == value).copied().unwrap_or(fallback).to_owned()
}

fn line(raw: &str, max: usize) -> String {
    let flat: String = raw.chars().map(|c| if c == '\n' || c == '\r' || c == '\t' { ' ' } else { c }).collect();
    clean_text(&flat).chars().take(max).collect::<String>().trim().to_owned()
}

fn body(raw: &str) -> String {
    let unix = raw.replace("\r\n", "\n").replace('\r', "\n");
    clean_text(&unix).chars().take(MD_MAX).collect::<String>().trim_end().to_owned()
}

fn link(raw: &str, strict: bool) -> Result<String, ApiError> {
    let raw = raw.trim();
    if raw.is_empty() {
        return Ok(String::new());
    }
    match http_url(raw) {
        Some(href) => Ok(href),
        None if strict => Err(bad("not a link. it needs to be an http or https address")),
        None => Ok(String::new()),
    }
}

fn hex_of(raw: &str, digits: usize) -> bool {
    raw.len() == digits + 1 && raw.starts_with('#') && raw[1..].bytes().all(|b| b.is_ascii_hexdigit())
}

fn color(raw: &str, strict: bool) -> Result<String, ApiError> {
    let raw = raw.trim();
    if raw.is_empty() {
        return Ok(String::new());
    }
    if hex_of(raw, 6) {
        return Ok(raw.to_ascii_lowercase());
    }
    if strict {
        return Err(bad("not a color. it needs to be #rrggbb"));
    }
    Ok(String::new())
}

fn see_through(raw: &str, strict: bool) -> Result<String, ApiError> {
    let raw = raw.trim().to_ascii_lowercase();
    if raw.is_empty() || raw == "transparent" || hex_of(&raw, 6) {
        return Ok(raw);
    }
    if hex_of(&raw, 8) {
        return Ok(match &raw[7..] {
            "ff" => raw[..7].to_owned(),
            "00" => "transparent".to_owned(),
            _ => raw,
        });
    }
    if strict {
        return Err(bad("not a color. it needs to be #rrggbb or #rrggbbaa"));
    }
    Ok(String::new())
}

fn valign(raw: &str, strict: bool) -> Result<String, ApiError> {
    if raw.is_empty() || VALIGNS.contains(&raw) {
        return Ok(pick(raw, &VALIGNS, "middle"));
    }
    if strict {
        return Err(bad(format!("bad vertical align. one of {}", VALIGNS.join(", "))));
    }
    Ok("middle".to_owned())
}

fn pad(raw: Option<i64>, strict: bool) -> Result<i64, ApiError> {
    match raw {
        None => Ok(PAD_DEFAULT),
        Some(n) if (0..=PAD_MAX).contains(&n) => Ok(n),
        Some(_) if strict => Err(bad(format!("padding is 0 to {PAD_MAX}"))),
        Some(n) => Ok(n.clamp(0, PAD_MAX)),
    }
}

fn file(id: i64, want: &str, have: &Files, strict: bool) -> Result<i64, ApiError> {
    if id <= 0 {
        return Ok(0);
    }
    match have.get(&id) {
        Some((kind, _)) if kind == want => Ok(id),
        Some(_) if strict => Err(bad("that file is a different kind")),
        None if strict => Err(bad("no such file")),
        _ => Ok(0),
    }
}

fn clean(b: &Block, have: &Files, strict: bool) -> Result<Block, ApiError> {
    let Some(kind) = KINDS.iter().copied().find(|k| *k == b.kind) else {
        return Err(bad(format!("bad kind. one of {}", KINDS.join(", "))));
    };
    let w = wants(kind);
    let mut out = Block {
        id: b.id.clone(),
        kind: kind.to_owned(),
        col: b.col,
        row: b.row,
        w: b.w,
        h: b.h,
        phone: pick(&b.phone, &PHONES, "full"),
        fill: pick(&b.fill, &FILLS, default_fill(kind)),
        accent: color(&b.accent, strict)?,
        paint: color(&b.paint, strict)?,
        ink: color(&b.ink, strict)?,
        edge: see_through(&b.edge, strict)?,
        tint: color(&b.tint, strict)?,
        from: color(&b.from, strict)?,
        to: color(&b.to, strict)?,
        font: pick(&b.font, &FONTS, "geist"),
        align: pick(&b.align, &ALIGNS, "left"),
        valign: valign(&b.valign, strict)?,
        pad: Some(pad(b.pad, strict)?),
        ..Block::default()
    };
    if w.title {
        out.title = line(&b.title, TITLE_MAX);
    }
    if w.sub {
        out.sub = line(&b.sub, SUB_MAX);
    }
    if w.md {
        out.md = body(&b.md);
    }
    if w.href {
        out.href = link(&b.href, strict)?;
    }
    if w.button {
        out.label = line(&b.label, LABEL_MAX);
        out.link = link(&b.link, strict)?;
    }
    if let Some(want) = w.file {
        let want = if kind == "image" && matches!(have.get(&b.file), Some((k, _)) if k == "video") { "video" } else { want };
        out.file = file(b.file, want, have, strict)?;
        out.video = kind == "image" && want == "video" && out.file > 0;
    }
    if out.fill == "image" {
        out.bg = file(b.bg, "image", have, strict)?;
    }
    if kind == "stats" {
        out.socials = b.socials;
    }
    if kind == "schedule" {
        out.days = days(&b.days);
    }
    if w.items {
        if strict && b.items.len() > ITEMS_MAX {
            return Err(bad(format!("{ITEMS_MAX} items in a block at most")));
        }
        for it in b.items.iter().take(ITEMS_MAX) {
            let file = if kind == "gallery" { file(it.file, "image", have, strict)? } else { 0 };
            out.items.push(Item { file, label: line(&it.label, LABEL_MAX), href: link(&it.href, strict)? });
        }
    }
    Ok(out)
}

fn day_text(raw: &str) -> String {
    let unix = raw.replace("\r\n", "\n").replace(['\r', '\t'], " ");
    clean_text(&unix).chars().take(DAY_MAX).collect::<String>().trim().to_owned()
}

fn days(raw: &[String]) -> Vec<String> {
    let mut out: Vec<String> = raw.iter().take(DAYS).map(|d| day_text(d)).collect();
    if out.iter().all(String::is_empty) {
        return Vec::new();
    }
    out.resize(DAYS, String::new());
    out
}

fn good_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= ID_MAX && id.bytes().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-')
}

fn fresh_id() -> String {
    format!("b{:x}", OsRng.next_u64() >> 24)
}

fn blamed(err: ApiError, b: &Block) -> ApiError {
    if good_id(&b.id) { err.block(&b.id) } else { err }
}

fn clean_all(blocks: &[Block], have: &Files, cols: i64) -> Result<Vec<Block>, ApiError> {
    if !good_cols(cols) {
        return Err(bad("bad grid size"));
    }
    if blocks.len() > BLOCKS_MAX {
        return Err(bad(format!("{BLOCKS_MAX} blocks at most")));
    }
    let mut out = blocks.iter().map(|b| clean(b, have, true).map_err(|e| blamed(e, b))).collect::<Result<Vec<_>, _>>()?;
    if let Some(b) = out.iter().find(|b| !on_grid(b, cols)) {
        return Err(blamed(bad("block off the grid"), b));
    }
    let mut taken = Taken::new(cols);
    for b in &out {
        if !taken.free(b) {
            return Err(blamed(bad("blocks overlap"), b));
        }
        taken.take(b);
    }
    let mut seen = HashSet::new();
    for b in &out {
        if good_id(&b.id) && !seen.insert(b.id.clone()) {
            return Err(blamed(bad("a block is on the page twice"), b));
        }
    }
    for b in out.iter_mut().filter(|b| !good_id(&b.id)) {
        loop {
            let id = fresh_id();
            if seen.insert(id.clone()) {
                b.id = id;
                break;
            }
        }
    }
    Ok(out)
}

fn normalize(blocks: &[Block], have: &Files, cols: i64) -> Vec<Block> {
    let mut seen = HashSet::new();
    settle(blocks.iter().take(BLOCKS_MAX).filter_map(|b| clean(b, have, false).ok()).filter(|b| good_id(&b.id) && seen.insert(b.id.clone())).collect(), cols)
}

fn doc_cols(doc: &Doc) -> i64 {
    if good_cols(doc.cols) { doc.cols } else { NEW_COLS }
}

fn laid(doc: &Doc) -> Vec<Block> {
    let cols = doc_cols(doc);
    if legacy_shape(&doc.blocks) {
        rescaled(&flow(&doc.blocks), SCALE_COLS, cols)
    } else if good_cols(doc.cols) || doc.blocks.is_empty() {
        doc.blocks.clone()
    } else {
        rescaled(&doc.blocks, SCALE_COLS, cols)
    }
}

fn read_doc(doc: &Doc, have: &Files) -> Page {
    let cols = doc_cols(doc);
    Page { cols, pcols: doc_pcols(doc), blocks: normalize(&laid(doc), have, cols) }
}

fn empty_page() -> Page {
    Page { cols: NEW_COLS, pcols: PHONE_COLS, blocks: Vec::new() }
}

fn files_of(blocks: &[Block]) -> impl Iterator<Item = i64> + '_ {
    blocks.iter().flat_map(|b| [b.file, b.bg].into_iter().chain(b.items.iter().map(|i| i.file))).filter(|id| *id > 0)
}

struct Loaded {
    row: Option<uuid::Uuid>,
    draft: Option<Doc>,
    published: Option<Doc>,
    have: Files,
    sizes: Sizes,
    socials: Value,
    joined: Option<DateTime<Utc>>,
    avatar: Option<i64>,
    rev: Option<i64>,
    version: Option<Version>,
}

type LoadRow = (uuid::Uuid, Option<Value>, Option<Value>, Value, Option<DateTime<Utc>>, Option<i64>, i64, Option<String>, Option<i64>, i64);

const PUT_DRAFT: &str = "UPDATE users SET about_draft = $2, updated_at = now(), about_stamp = $3, about_stamp_at = clock_timestamp(),
        about_stamp_of = md5(id::text || chr(31) || coalesce($2::jsonb::text, '') || chr(31) || coalesce(about_published::text, ''))
     WHERE name = $1";

const PUBLISH: &str = "UPDATE users SET about_published = $2, about_draft = NULL, updated_at = now(), about_stamp = $3, about_stamp_at = clock_timestamp(),
        about_stamp_of = md5(id::text || chr(31) || chr(31) || coalesce($2::jsonb::text, ''))
     WHERE name = $1";

macro_rules! has_page_sql {
    ($row:literal) => {
        concat!(
            "(",
            $row,
            ".password_hash IS NOT NULL AND ",
            $row,
            ".about_published IS NOT NULL AND CASE WHEN pg_column_size(",
            $row,
            ".about_published) > 2000 THEN true ELSE jsonb_typeof(",
            $row,
            ".about_published->'blocks') IS NOT DISTINCT FROM 'array' AND jsonb_path_exists(",
            $row,
            ".about_published, '$.blocks[*] ? (!((@.kind == \"text\" || @.kind == \"quote\") && !(@.md like_regex \"[^[:space:]]\"))",
            " && !((@.kind == \"image\" || @.kind == \"clip\" || @.kind == \"sound\") && !(@.file > 0))",
            " && !(@.kind == \"gallery\" && !exists(@.items[*]))",
            " && !(@.kind == \"buttons\" && !exists(@.items[*] ? (@.label like_regex \"[^[:space:]]\")))",
            " && !(@.kind == \"panel\" && !(@.title like_regex \"[^[:space:]]\") && !(@.md like_regex \"[^[:space:]]\") && !(@.label like_regex \"[^[:space:]]\") && !(@.file > 0))",
            " && !(@.kind == \"socials\" && $links == false))', jsonb_build_object('links', COALESCE(",
            $row,
            ".socials->'links', '[]') <> '[]'), true) END)"
        )
    };
}
pub(crate) use has_page_sql;

const STAMP_LEN: std::ops::RangeInclusive<usize> = 8..=64;
const OVER_MAX: usize = 64;

async fn sized_files_for(conn: &mut PgConnection, name: &str) -> Result<(Files, Sizes), ApiError> {
    let files: Vec<FileRow> = sqlx::query_as("SELECT id, kind, mime, width, height FROM about_files WHERE name = $1").bind(name).fetch_all(&mut *conn).await?;
    let sizes = files.iter().filter(|file| file.1 == "image").map(|(id, _, _, w, h)| (*id, w.zip(*h))).collect();
    Ok((files.into_iter().map(|(id, kind, mime, _, _)| (id, (kind, mime))).collect(), sizes))
}

async fn files_for(conn: &mut PgConnection, name: &str) -> Result<Files, ApiError> {
    Ok(sized_files_for(conn, name).await?.0)
}

fn sizes_on(blocks: &[Block], sizes: &Sizes) -> HashMap<i64, [i32; 2]> {
    files_of(blocks).filter_map(|id| Some((id, sizes.get(&id).copied().flatten()?))).filter(|(_, (w, h))| *w > 0 && *h > 0).map(|(id, (w, h))| (id, [w, h])).collect()
}

fn measure_shown(s: &AppState, name: &str, l: &Loaded) -> Option<JoinHandle<()>> {
    let row = l.row?;
    let (_, page) = pages(l);
    let unknown: HashSet<i64> = files_of(&page.blocks).filter(|id| l.sizes.get(id).is_some_and(Option::is_none)).collect();
    measure(s, row, name, unknown.into_iter().filter_map(|id| Some((id, l.have.get(&id)?.1.clone()))).collect())
}

async fn load(conn: &mut PgConnection, name: &str, versioned: bool) -> Result<Loaded, ApiError> {
    let row: Option<LoadRow> = sqlx::query_as(
        "SELECT id, about_draft, about_published, socials, CASE WHEN password_hash IS NOT NULL THEN created_at END,
                (EXTRACT(EPOCH FROM avatar_at))::bigint, profile_rev,
                CASE WHEN about_stamp_of = state.sum THEN about_stamp ELSE '~' || state.sum END,
                (EXTRACT(EPOCH FROM clock_timestamp() - CASE WHEN about_stamp_of = state.sum THEN about_stamp_at ELSE updated_at END) * 1000)::bigint,
                (EXTRACT(EPOCH FROM clock_timestamp()) * 1000)::bigint
         FROM users
         LEFT JOIN LATERAL (SELECT md5(id::text || chr(31) || coalesce(about_draft::text, '') || chr(31) || coalesce(about_published::text, '')) AS sum WHERE $2) state ON true
         WHERE name = $1",
    )
    .bind(name)
    .bind(versioned)
    .fetch_optional(&mut *conn)
    .await?;
    let (have, sizes) = sized_files_for(conn, name).await?;
    let Some((row, draft, published, socials, joined, avatar, rev, stamp, age, now)) = row else {
        return Ok(Loaded { row: None, draft: None, published: None, have, sizes, socials: Value::Null, joined: None, avatar: None, rev: None, version: None });
    };
    let doc = |v: Option<Value>| v.and_then(|v| serde_json::from_value::<Doc>(v).ok());
    Ok(Loaded {
        row: Some(row),
        draft: doc(draft),
        published: doc(published),
        have,
        sizes,
        socials,
        joined,
        avatar,
        rev: Some(rev),
        version: stamp.map(|stamp| Version { stamp, age_ms: age.unwrap_or(0), now_ms: now }),
    })
}

fn good_stamp(stamp: &str) -> bool {
    STAMP_LEN.contains(&stamp.len()) && stamp.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-')
}

fn checked(turn: Turn) -> Result<Turn, ApiError> {
    let known = |stamp: &String| good_stamp(stamp.strip_prefix('~').unwrap_or(stamp));
    let good = turn.stamp.as_ref().is_none_or(|stamp| good_stamp(stamp)) && turn.over.as_ref().is_none_or(|over| over.len() <= OVER_MAX && over.iter().all(known));
    if good { Ok(turn) } else { Err(bad("bad draft stamp")) }
}

fn turn_at(turn: &Turn, version: Option<&Version>) -> Place {
    let Some(now) = version.map(|v| v.stamp.as_str()) else { return Place::Next };
    if turn.stamp.as_deref() == Some(now) {
        return Place::Stored;
    }
    match &turn.over {
        Some(over) if !over.iter().any(|stamp| stamp == now) => Place::Moved,
        _ => Place::Next,
    }
}

fn stamp_of(turn: Turn) -> String {
    turn.stamp.unwrap_or_else(|| {
        let mut raw = [0u8; 16];
        OsRng.fill_bytes(&mut raw);
        raw.iter().map(|b| format!("{b:02x}")).collect()
    })
}

fn moved(version: &Version) -> Response {
    let body = json!({ "error": "the draft changed since", "code": "draft_moved", "version": version.stamp, "age": version.age_ms, "now": version.now_ms });
    (StatusCode::CONFLICT, Json(body)).into_response()
}

fn pages(l: &Loaded) -> (Page, Page) {
    let published = match &l.published {
        Some(doc) => read_doc(doc, &l.have),
        None => empty_page(),
    };
    let draft = match &l.draft {
        Some(doc) => read_doc(doc, &l.have),
        None => published.clone(),
    };
    (draft, published)
}

fn draw(texts: &[String]) -> Drawn {
    let texts = render_page(texts.iter().map(String::as_str));
    Drawn { cut: texts.iter().any(|text| text.cut), texts: texts.into_iter().map(|text| text.html).collect() }
}

fn shown<'a>(blocks: &'a [Block], drawn: &Drawn) -> Vec<Shown<'a>> {
    blocks.iter().zip(&drawn.texts).map(|(block, html)| Shown { block, html: html.clone() }).collect()
}

async fn draw_aside(texts: Vec<String>) -> Option<Arc<Drawn>> {
    let place = DRAWING.acquire().await.ok()?;
    holding(place, move || draw(&texts)).await.inspect_err(|e| log::error!("an about page was not drawn: {e}")).ok().map(Arc::new)
}

async fn drawn(blocks: &[Block]) -> Result<Arc<Drawn>, ApiError> {
    let texts: Vec<String> = blocks.iter().map(|b| b.md.clone()).collect();
    match while_here(DRAWINGS.join(&json!(texts).to_string(), || draw_aside(texts))).await {
        Some(Some(drawn)) => Ok(drawn),
        Some(None) => Err(ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "could not draw the page")),
        None => Err(ApiError::new(StatusCode::SERVICE_UNAVAILABLE, TRY_AGAIN)),
    }
}

async fn followers(s: &AppState, name: &str) -> Result<i64, sqlx::Error> {
    Ok(crate::follows::stats(&s.db, name, None).await?.followers)
}

async fn answer(l: &Loaded, page: &Page, followers: i64) -> Result<(Value, bool), ApiError> {
    let socials = serde_json::from_value::<crate::profile::Socials>(l.socials.clone()).unwrap_or_default();
    let drawn = drawn(&page.blocks).await?;
    Ok((json!({ "blocks": shown(&page.blocks, &drawn), "cols": page.cols, "pcols": page.pcols, "sizes": sizes_on(&page.blocks, &l.sizes), "followers": followers, "joined": l.joined, "avatar": l.avatar, "socials": socials, "rev": l.rev }), drawn.cut))
}

pub(crate) fn blank(b: &Block, socials: usize) -> bool {
    match b.kind.as_str() {
        "text" | "quote" => b.md.trim().is_empty(),
        "image" | "clip" | "sound" => b.file == 0,
        "gallery" => b.items.is_empty(),
        "buttons" => !b.items.iter().any(|i| !i.label.trim().is_empty()),
        "socials" => socials == 0,
        "panel" => b.title.trim().is_empty() && b.md.trim().is_empty() && b.file == 0 && b.label.trim().is_empty(),
        _ => false,
    }
}

pub(crate) struct Published {
    pub(crate) cols: i64,
    pub(crate) blocks: Vec<Block>,
    row: Option<uuid::Uuid>,
    have: Files,
    pub(crate) socials: Vec<String>,
}

impl Published {
    pub(crate) fn layout(&self) -> Option<String> {
        if self.blocks.is_empty() {
            return None;
        }
        serde_json::to_string(&(self.cols, &self.blocks)).ok()
    }
}

pub(crate) async fn published(s: &AppState, name: &str) -> Result<Published, ApiError> {
    let mut conn = s.db.acquire().await?;
    let l = load(&mut conn, name, false).await?;
    drop(conn);
    let (_, page) = pages(&l);
    let socials = serde_json::from_value::<crate::profile::Socials>(l.socials.clone()).unwrap_or_default();
    let kinds: Vec<String> = socials.links.iter().filter_map(|k| serde_json::to_value(k.kind).ok().and_then(|v| v.as_str().map(str::to_owned))).collect();
    let blocks = page.blocks.into_iter().filter(|b| !blank(b, kinds.len())).collect();
    Ok(Published { cols: page.cols, blocks, row: l.row, have: l.have, socials: kinds })
}

pub(crate) async fn file_bytes(s: &AppState, p: &Published, id: i64) -> Option<Vec<u8>> {
    let row = p.row?;
    let (kind, mime) = p.have.get(&id)?;
    if kind != "image" {
        return None;
    }
    s3::get(&s.s3, &about_key(row, id, ext_of(mime))).await.ok().flatten()
}

pub(crate) fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/users/{name}/about-blocks", get(get_published).put(put_draft).layer(DefaultBodyLimit::max(MAX_DOC)))
        .route("/api/users/{name}/about-blocks/draft", get(get_draft))
        .route("/api/users/{name}/about-blocks/publish", post(publish).layer(DefaultBodyLimit::max(MAX_DOC)))
        .route("/api/users/{name}/about-blocks/presets", get(get_presets))
        .route("/api/users/{name}/about-blocks/presets/{slot}", put(put_preset).delete(delete_preset).layer(DefaultBodyLimit::max(MAX_DOC)))
}

async fn get_published(State(s): State<AppState>, Name(name): Name) -> ApiResult {
    let mut conn = s.db.acquire().await?;
    let mut l = load(&mut conn, &name, false).await?;
    drop(conn);
    if l.joined.is_none() {
        return Err(ApiError::no_such_user());
    }
    if let Some(measuring) = measure_shown(&s, &name, &l) {
        if tokio::time::timeout(MEASURE_WAIT, measuring).await.is_ok() {
            l.sizes = sized_files_for(&mut *s.db.acquire().await?, &name).await?.1;
        }
    }
    let (_, published) = pages(&l);
    Ok(Json(answer(&l, &published, followers(&s, &name).await?).await?.0))
}

async fn draft_answer(l: &Loaded, followers: i64) -> ApiResult {
    let (draft, published) = pages(l);
    let (mut out, cut) = answer(l, &draft, followers).await?;
    out["cut"] = json!(cut);
    out["changed"] = json!(draft != published);
    out["version"] = json!(l.version.as_ref().map(|v| &v.stamp));
    out["age"] = json!(l.version.as_ref().map(|v| v.age_ms));
    out["now"] = json!(l.version.as_ref().map(|v| v.now_ms));
    out["owner"] = json!(l.row);
    Ok(Json(out))
}

async fn get_draft(State(s): State<AppState>, Name(name): Name, me: Me) -> ApiResult {
    crate::auth::may_act_as(&name, &me)?;
    let mut conn = s.db.acquire().await?;
    let l = load(&mut conn, &name, true).await?;
    drop(conn);
    draft_answer(&l, followers(&s, &name).await?).await
}

pub(crate) async fn locked<T, F>(db: &PgPool, name: &str, work: F) -> Result<T, ApiError>
where
    F: for<'c> FnOnce(&'c mut PgConnection) -> std::pin::Pin<Box<dyn std::future::Future<Output = Result<T, ApiError>> + Send + 'c>>,
{
    let mut tx = db.begin().await?;
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1))").bind(format!("about-blocks:{name}")).execute(&mut *tx).await?;
    let out = work(&mut tx).await?;
    tx.commit().await?;
    Ok(out)
}

fn draft_doc(body: DraftBody, have: &Files) -> Result<Doc, ApiError> {
    let cols = body.cols;
    let pcols = body.pcols.unwrap_or(PHONE_COLS);
    if !good_pcols(pcols) {
        return Err(bad("bad phone grid size"));
    }
    let blocks = clean_all(&body.blocks, have, cols)?;
    Ok(Doc { cols, pcols: stored_pcols(pcols), blocks })
}

fn doc_of(page: Page) -> Doc {
    Doc { cols: page.cols, pcols: stored_pcols(page.pcols), blocks: page.blocks }
}

async fn saved(s: &AppState, name: &str, row: uuid::Uuid, saved: Saved) -> Result<Response, ApiError> {
    match saved {
        Saved::Moved(version) => {
            log::info!("{name}: about save refused, the draft changed since");
            Ok(moved(&version))
        }
        Saved::Done(l, stale) => {
            drop_objects(s, name, row, stale).await;
            let followers = crate::db_pool::follow_up(|| followers(s, name)).await?;
            Ok(draft_answer(&l, followers).await?.into_response())
        }
    }
}

async fn put_draft(State(s): State<AppState>, Name(name): Name, me: Me, body: Result<Json<DraftBody>, JsonRejection>) -> Result<Response, ApiError> {
    let Json(mut body) = body.map_err(|_| bad("bad json body"))?;
    let row = crate::auth::may_act_as(&name, &me)?.id;
    if body.blocks.len() > BLOCKS_MAX {
        return Err(bad(format!("{BLOCKS_MAX} blocks at most")));
    }
    let turn = checked(Turn { stamp: body.stamp.take(), over: body.over.take() })?;
    let who = name.clone();
    let done = locked(&s.db, &name, move |conn| {
        Box::pin(async move {
            let l = load(conn, &who, true).await?;
            match (turn_at(&turn, l.version.as_ref()), &l.version) {
                (Place::Stored, _) => return Ok(Saved::Done(Box::new(l), Stale::default())),
                (Place::Moved, Some(version)) => return Ok(Saved::Moved(version.clone())),
                _ => {}
            }
            let used = kept_by_blocks(conn, &who).await?;
            let doc = serde_json::to_value(draft_doc(body, &l.have)?).map_err(|_| ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "could not save the page"))?;
            sqlx::query(PUT_DRAFT).bind(&who).bind(doc).bind(stamp_of(turn)).execute(&mut *conn).await?;
            let stale = sweep(conn, &who, &used).await?;
            let l = load(conn, &who, true).await?;
            log::info!("{who}: about draft saved");
            Ok(Saved::Done(Box::new(l), stale))
        })
    })
    .await?;
    saved(&s, &name, row, done).await
}

async fn publish(State(s): State<AppState>, Name(name): Name, me: Me, body: Result<Option<Json<DraftBody>>, JsonRejection>) -> Result<Response, ApiError> {
    let mut body = body.map_err(|_| bad("bad json body"))?.map(|Json(b)| b);
    let row = crate::auth::may_act_as(&name, &me)?.id;
    if body.as_ref().is_some_and(|b| b.blocks.len() > BLOCKS_MAX) {
        return Err(bad(format!("{BLOCKS_MAX} blocks at most")));
    }
    let turn = checked(body.as_mut().map(|b| Turn { stamp: b.stamp.take(), over: b.over.take() }).unwrap_or_default())?;
    let who = name.clone();
    let done = locked(&s.db, &name, move |conn| {
        Box::pin(async move {
            let l = load(conn, &who, true).await?;
            match (turn_at(&turn, l.version.as_ref()), &l.version) {
                (Place::Stored, _) => return Ok(Saved::Done(Box::new(l), Stale::default())),
                (Place::Moved, Some(version)) => return Ok(Saved::Moved(version.clone())),
                _ => {}
            }
            let page = match body {
                Some(b) => draft_doc(b, &l.have)?,
                None => doc_of(pages(&l).0),
            };
            let used = kept_by_blocks(conn, &who).await?;
            let doc = serde_json::to_value(page).map_err(|_| ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "could not publish the page"))?;
            sqlx::query(PUBLISH).bind(&who).bind(doc).bind(stamp_of(turn)).execute(&mut *conn).await?;
            let stale = sweep(conn, &who, &used).await?;
            let l = load(conn, &who, true).await?;
            log::info!("{who}: about page published");
            Ok(Saved::Done(Box::new(l), stale))
        })
    })
    .await?;
    saved(&s, &name, row, done).await
}

fn slot_of(raw: &str) -> Result<usize, ApiError> {
    match raw.parse::<usize>() {
        Ok(n) if (1..=PRESETS).contains(&n) => Ok(n - 1),
        _ => Err(bad("bad preset slot")),
    }
}

fn slots_of(raw: Option<Value>) -> Slots {
    let mut slots: Slots = match raw {
        Some(Value::Array(list)) => list.into_iter().take(PRESETS).map(|v| if v.is_null() { None } else { serde_json::from_value::<Doc>(v).ok() }).collect(),
        _ => Vec::new(),
    };
    slots.resize(PRESETS, None);
    slots
}

fn with_slot(mut slots: Slots, at: usize, doc: Option<Doc>) -> Slots {
    slots.resize(PRESETS, None);
    if let Some(slot) = slots.get_mut(at) {
        *slot = doc;
    }
    slots
}

fn preset_doc(body: DraftBody, have: &Files) -> Result<Doc, ApiError> {
    if body.blocks.len() > BLOCKS_MAX {
        return Err(bad(format!("{BLOCKS_MAX} blocks at most")));
    }
    let doc = draft_doc(body, have)?;
    if serde_json::to_vec(&doc).map_or(true, |bytes| bytes.len() > MAX_DOC) {
        return Err(bad("preset too big"));
    }
    Ok(doc)
}

fn slots_answer(slots: &Slots, have: &Files) -> Value {
    let shown: Vec<Value> = slots
        .iter()
        .map(|slot| match slot {
            Some(doc) => {
                let page = read_doc(doc, have);
                json!({ "cols": page.cols, "pcols": page.pcols, "blocks": page.blocks })
            }
            None => Value::Null,
        })
        .collect();
    json!({ "slots": shown })
}

fn slot_files(slots: &Slots) -> HashSet<i64> {
    slots.iter().flatten().flat_map(|doc| files_of(&doc.blocks)).collect()
}

fn path_name(raw: &str) -> Result<String, ApiError> {
    let name = raw.trim().to_lowercase();
    if !crate::valid_name(&name) {
        return Err(ApiError::bad_name());
    }
    Ok(name)
}

async fn get_presets(State(s): State<AppState>, Name(name): Name, me: Me) -> ApiResult {
    crate::auth::may_act_as(&name, &me)?;
    let mut conn = s.db.acquire().await?;
    let raw: Option<Option<Value>> = sqlx::query_scalar("SELECT about_presets FROM users WHERE name = $1").bind(&name).fetch_optional(&mut *conn).await?;
    let have = files_for(&mut conn, &name).await?;
    Ok(Json(slots_answer(&slots_of(raw.flatten()), &have)))
}

async fn put_preset(
    State(s): State<AppState>,
    Path((raw, slot)): Path<(String, String)>,
    me: Me,
    body: Result<Json<DraftBody>, JsonRejection>,
) -> ApiResult {
    let name = path_name(&raw)?;
    let Json(body) = body.map_err(|_| bad("bad json body"))?;
    let row = crate::auth::may_act_as(&name, &me)?.id;
    let at = slot_of(&slot)?;
    if body.blocks.len() > BLOCKS_MAX {
        return Err(bad(format!("{BLOCKS_MAX} blocks at most")));
    }
    set_preset(&s, name, row, at, Some(body)).await
}

async fn delete_preset(State(s): State<AppState>, Path((raw, slot)): Path<(String, String)>, me: Me) -> ApiResult {
    let name = path_name(&raw)?;
    let row = crate::auth::may_act_as(&name, &me)?.id;
    let at = slot_of(&slot)?;
    set_preset(&s, name, row, at, None).await
}

async fn set_preset(s: &AppState, name: String, row: uuid::Uuid, at: usize, body: Option<DraftBody>) -> ApiResult {
    let who = name.clone();
    let (out, stale) = locked(&s.db, &name, move |conn| {
        Box::pin(async move {
            let have = files_for(conn, &who).await?;
            let doc = body.map(|body| preset_doc(body, &have)).transpose()?;
            let raw: Option<Value> = sqlx::query_scalar("SELECT about_presets FROM users WHERE name = $1 FOR UPDATE").bind(&who).fetch_one(&mut *conn).await?;
            let used = kept_by_blocks(conn, &who).await?;
            let slots = with_slot(slots_of(raw), at, doc);
            let stored = serde_json::to_value(&slots).map_err(|_| ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "could not save the preset"))?;
            sqlx::query("UPDATE users SET about_presets = $2 WHERE name = $1").bind(&who).bind(stored).execute(&mut *conn).await?;
            let stale = sweep(conn, &who, &used).await?;
            log::info!("{who}: about preset {} saved", at + 1);
            Ok((slots_answer(&slots, &have), stale))
        })
    })
    .await?;
    drop_objects(s, &name, row, stale).await;
    Ok(Json(out))
}

pub(crate) async fn kept_by_blocks(conn: &mut PgConnection, name: &str) -> Result<HashSet<i64>, sqlx::Error> {
    let row: Option<(Option<Value>, Option<Value>, Option<Value>)> =
        sqlx::query_as("SELECT about_draft, about_published, about_presets FROM users WHERE name = $1").bind(name).fetch_optional(&mut *conn).await?;
    let mut kept = HashSet::new();
    let Some((draft, published, presets)) = row else { return Ok(kept) };
    for doc in [draft, published].into_iter().flatten() {
        if let Ok(doc) = serde_json::from_value::<Doc>(doc) {
            kept.extend(files_of(&doc.blocks));
        }
    }
    kept.extend(slot_files(&slots_of(presets)));
    Ok(kept)
}

type Stale = Vec<(i64, String)>;

async fn sweep(conn: &mut PgConnection, name: &str, used: &HashSet<i64>) -> Result<Stale, ApiError> {
    let kept = kept_by_blocks(&mut *conn, name).await?;
    let left: Vec<i64> = used.difference(&kept).copied().collect();
    if !left.is_empty() {
        sqlx::query("UPDATE about_files SET last_used_at = now() WHERE name = $1 AND id = ANY($2)").bind(name).bind(&left).execute(&mut *conn).await?;
    }
    let old: Stale = sqlx::query_as(
        "SELECT id, mime FROM about_files WHERE name = $1 AND last_used_at < now() - interval '1 day'",
    )
    .bind(name)
    .fetch_all(&mut *conn)
    .await?;
    let stale: Stale = old.into_iter().filter(|(id, _)| !kept.contains(id)).collect();
    if !stale.is_empty() {
        let ids: Vec<i64> = stale.iter().map(|(id, _)| *id).collect();
        sqlx::query("DELETE FROM about_files WHERE name = $1 AND id = ANY($2)").bind(name).bind(&ids).execute(&mut *conn).await?;
    }
    Ok(stale)
}

async fn drop_objects(s: &AppState, name: &str, row: uuid::Uuid, stale: Stale) {
    if stale.is_empty() {
        return;
    }
    for (id, mime) in &stale {
        for key in about_keys(row, *id, mime) {
            if let Err(e) = s3::delete(&s.s3, &key).await {
                log::warn!("s3: {name}'s about file {id} is on no page, and the object stayed: {e}");
            }
        }
    }
    crate::cf_purge::purge(stale.iter().flat_map(|(id, _)| file_srcs(name, *id)).collect());
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Condvar, Mutex};
    use std::time::Duration;

    use futures_util::future::{join_all, FutureExt};
    use tokio::runtime::{Builder, Runtime};

    use crate::about_files::{Cleaned, PAGE_HTML_MAX};

    const SOON: Duration = Duration::from_secs(20);

    static ALONE: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    static HELD: Mutex<Held> = Mutex::new(Held { texts: Vec::new(), begun: Vec::new() });
    static OPENED: Condvar = Condvar::new();

    struct Held {
        texts: Vec<String>,
        begun: Vec<String>,
    }

    struct Hold(Vec<String>);

    impl Hold {
        fn of(texts: &[String]) -> Hold {
            HELD.lock().unwrap().texts.extend_from_slice(texts);
            Hold(texts.to_vec())
        }

        fn begun(&self) -> usize {
            HELD.lock().unwrap().begun.iter().filter(|text| self.0.contains(text)).count()
        }

        async fn until_begun(&self, count: usize) {
            let wait = async {
                while self.begun() < count {
                    tokio::time::sleep(Duration::from_millis(5)).await;
                }
            };
            tokio::time::timeout(SOON, wait).await.expect("the held pages are being drawn");
        }
    }

    impl Drop for Hold {
        fn drop(&mut self) {
            HELD.lock().unwrap().texts.retain(|text| !self.0.contains(text));
            OPENED.notify_all();
        }
    }

    pub(super) fn render_page<'a>(texts: impl Iterator<Item = &'a str>) -> Vec<Cleaned> {
        let texts: Vec<&str> = texts.collect();
        let waits = |held: &mut Held| texts.iter().any(|text| held.texts.iter().any(|one| one == text));
        let mut held = HELD.lock().unwrap();
        if waits(&mut held) {
            held.begun.extend(texts.iter().map(|text| (*text).to_owned()));
            held = OPENED.wait_while(held, waits).unwrap();
        }
        drop(held);
        crate::about_md::render_page(texts.into_iter())
    }

    fn of_text(md: &str) -> Vec<Block> {
        vec![Block { kind: "text".into(), md: md.into(), ..Block::default() }]
    }

    #[test]
    #[ignore]
    fn about_pages_are_drawn_beside_other_requests() {
        let _alone = ALONE.blocking_lock();
        let runtime = |threads| -> Runtime { Builder::new_multi_thread().worker_threads(threads).enable_all().build().unwrap() };
        let (server, visitors) = (runtime(4), runtime(1));
        let names: Vec<String> = (0..9).map(|n| format!("aside-{}-{n}", std::process::id())).collect();
        let (held, normal) = names.split_at(8);
        let (db, addr) = server.block_on(async {
            let s = crate::test_state(crate::auth::tests::test_db().await, crate::shield::Config::from_vars(|_| None)).await;
            for name in &names {
                let id = crate::auth::tests::row(&s.db, name, Some("h")).await;
                let doc = json!({ "cols": 16, "blocks": [{ "id": "a", "kind": "text", "col": 1, "row": 1, "w": 4, "h": 4, "md": name }] });
                sqlx::query("UPDATE users SET about_published = $2 WHERE id = $1").bind(id).bind(doc).execute(&s.db).await.unwrap();
            }
            let app = routes().merge(crate::boards::routes()).with_state(s.clone());
            (s.db.clone(), crate::finish::tests::served(app).await)
        });
        let hold = Hold::of(held);
        let http = reqwest::Client::new();
        let get = |path: String| {
            let asked = http.get(format!("http://{addr}{path}")).send();
            async move {
                let answer = asked.await.unwrap();
                (answer.status(), answer.json::<Value>().await.unwrap())
            }
        };
        let open = |name: &String| visitors.spawn(get(format!("/api/users/{name}/about-blocks")));
        let mut pages: Vec<_> = held.iter().map(open).collect();
        visitors.block_on(async {
            hold.until_begun(1).await;
            for _ in 0..100 {
                let (status, _) = tokio::time::timeout(SOON, get("/api/boards".to_owned())).await.expect("the board list is answered meanwhile");
                assert_eq!(status, StatusCode::OK);
            }
            hold.until_begun(DRAWN_AT_ONCE).await;
            pages.extend(normal.iter().map(open));
        });
        assert_eq!(hold.begun(), DRAWN_AT_ONCE);
        assert!(pages.iter().all(|page| !page.is_finished()), "a page waits for its turn");
        drop(hold);
        for (name, page) in names.iter().zip(pages) {
            let (status, page) = visitors.block_on(async { tokio::time::timeout(SOON, page).await.expect("every page opens") }).unwrap();
            assert_eq!((status, &page["blocks"][0]["html"]), (StatusCode::OK, &json!(format!("<p>{name}</p>"))));
        }
        server.block_on(sqlx::query("DELETE FROM users WHERE name = ANY($1)").bind(&names).execute(&db)).unwrap();
    }

    #[tokio::test]
    async fn a_page_opened_many_times_at_once_is_drawn_once() {
        let _alone = ALONE.lock().await;
        let text = ["opened by many".to_owned()];
        let hold = Hold::of(&text);
        let opened = tokio::spawn(async move { join_all((0..5).map(|_| async { drawn(&of_text(&text[0])).await })).await });
        hold.until_begun(1).await;
        HELD.lock().unwrap().texts.clear();
        OPENED.notify_all();
        let pages = tokio::time::timeout(SOON, opened).await.expect("every page opens").unwrap();
        assert_eq!(pages.len(), 5);
        assert!(pages.into_iter().all(|page| page.is_ok_and(|page| page.texts == ["<p>opened by many</p>"])));
        assert_eq!(hold.begun(), 1);
    }

    #[tokio::test]
    async fn a_page_nobody_waits_for_any_more_is_not_drawn() {
        let _alone = ALONE.lock().await;
        let texts = |names: [&str; 2]| names.map(str::to_owned);
        let (first, left) = (Hold::of(&texts(["first", "second"])), Hold::of(&texts(["a reader left", "a writer left"])));
        let going: Vec<_> = first.0.iter().map(|text| of_text(text)).map(|page| tokio::spawn(async move { drawn(&page).await.is_ok() })).collect();
        first.until_begun(2).await;
        let page = of_text(&left.0[0]);
        let mut reader = Box::pin(drawn(&page));
        assert!((&mut reader).now_or_never().is_none());
        drop(reader);
        let page = of_text(&left.0[1]);
        let (here, writer) = crate::finish::apart(async move { drawn(&page).await.err().map(|e| e.status()) });
        drop(here);
        let said = tokio::time::timeout(SOON, writer).await.expect("the writer who left does not wait").unwrap();
        assert_eq!(said, Some(StatusCode::SERVICE_UNAVAILABLE));
        drop(first);
        for page in going {
            assert!(page.await.unwrap());
        }
        let next = of_text("next");
        assert!(tokio::time::timeout(SOON, drawn(&next)).await.expect("the line is free again").is_ok());
        assert_eq!(left.begun(), 0);
    }

    #[tokio::test]
    #[ignore]
    async fn a_name_without_an_account_has_no_about_page() {
        let s = crate::test_state(crate::auth::tests::test_db().await, crate::shield::Config::from_vars(|_| None)).await;
        let run = std::process::id();
        let real = format!("nsa-real-{run}");
        let bare = format!("nsa-bare-{run}");
        let id = crate::auth::tests::row(&s.db, &real, Some("h")).await;
        let bare_id = crate::auth::tests::row(&s.db, &bare, None).await;
        for name in [format!("nsa-nobody-{run}"), bare.clone()] {
            let err = get_published(State(s.clone()), Name(name.clone())).await.err().expect("no account");
            assert_eq!((err.status(), err.1.as_str()), (StatusCode::NOT_FOUND, "no such user"), "{name}");
        }
        let Json(page) = get_published(State(s.clone()), Name(real.clone())).await.expect("an account");
        let mut keys: Vec<&str> = page.as_object().unwrap().keys().map(String::as_str).collect();
        keys.sort_unstable();
        assert_eq!(keys, ["avatar", "blocks", "cols", "followers", "joined", "pcols", "rev", "sizes", "socials"]);
        assert!(page["joined"].is_string());
        sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(vec![id, bare_id]).execute(&s.db).await.unwrap();
    }

    #[tokio::test]
    #[ignore]
    async fn has_page_says_what_the_page_shows() {
        let s = crate::test_state(crate::auth::tests::test_db().await, crate::shield::Config::from_vars(|_| None)).await;
        let run = std::process::id();
        let name = format!("hp{run}");
        let id = crate::auth::tests::row(&s.db, &name, Some("h")).await;
        let long = "word ".repeat(900);
        let cases = [
            (Value::Null, false),
            (json!({ "cols": 16, "blocks": [] }), false),
            (json!({ "cols": 16 }), false),
            (json!([]), false),
            (json!({ "blocks": "odd" }), false),
            (json!({ "cols": 16, "blocks": [{ "kind": "text", "md": " \n " }] }), false),
            (json!({ "cols": 16, "blocks": [{ "kind": "text", "md": "\n hi" }] }), true),
            (json!({ "cols": 16, "blocks": [{ "kind": "image", "file": 0 }] }), false),
            (json!({ "cols": 16, "blocks": [{ "kind": "image", "file": 0 }, { "kind": "image", "file": 3 }] }), true),
            (json!({ "cols": 16, "blocks": [{ "kind": "socials" }] }), false),
            (json!({ "cols": 16, "blocks": [{ "kind": "heading", "title": "hi" }] }), true),
            (json!({ "cols": 16, "blocks": [{ "kind": "text", "md": long }] }), true),
            (json!({ "cols": 16, "blocks": [{ "kind": "gallery" }] }), false),
            (json!({ "cols": 16, "blocks": [{ "kind": "gallery", "items": [] }] }), false),
            (json!({ "cols": 16, "blocks": [{ "kind": "gallery", "items": [{ "file": 3 }] }] }), true),
            (json!({ "cols": 16, "blocks": [{ "kind": "buttons" }] }), false),
            (json!({ "cols": 16, "blocks": [{ "kind": "buttons", "items": [{ "href": "https://a.co" }, { "label": " " }] }] }), false),
            (json!({ "cols": 16, "blocks": [{ "kind": "buttons", "items": [{ "label": " " }, { "label": "go" }] }] }), true),
            (json!({ "cols": 16, "blocks": [{ "kind": "panel" }] }), false),
            (json!({ "cols": 16, "blocks": [{ "kind": "panel", "title": " ", "md": "\n", "file": 0, "label": "" }] }), false),
            (json!({ "cols": 16, "blocks": [{ "kind": "panel", "title": "hi" }] }), true),
            (json!({ "cols": 16, "blocks": [{ "kind": "panel", "md": "hi" }] }), true),
            (json!({ "cols": 16, "blocks": [{ "kind": "panel", "file": 3 }] }), true),
            (json!({ "cols": 16, "blocks": [{ "kind": "panel", "label": "go" }] }), true),
            (json!({ "cols": 16, "blocks": [{ "kind": "gallery" }, { "kind": "buttons" }, { "kind": "panel" }] }), false),
            (json!({ "cols": 16, "blocks": [{ "kind": "gallery" }, { "kind": "divider" }] }), true),
        ];
        let said = |sql: &'static str| sqlx::query_scalar::<_, bool>(sql).bind(id).fetch_one(&s.db);
        const FLAG: &str = concat!("SELECT ", has_page_sql!("u"), " FROM users u WHERE u.id = $1");
        for (doc, want) in cases {
            let doc = (!doc.is_null()).then_some(doc);
            sqlx::query("UPDATE users SET about_published = $2 WHERE id = $1").bind(id).bind(&doc).execute(&s.db).await.unwrap();
            assert_eq!(said(FLAG).await.unwrap(), want, "{doc:?}");
            assert_eq!(crate::profile::load_profile(&s.db, &name).await.unwrap().unwrap().has_page, want);
        }
        let linked = json!({ "layout": "row", "size": "medium", "links": [{ "kind": "github", "url": "https://github.com/a" }] });
        sqlx::query("UPDATE users SET socials = $2, about_published = $3 WHERE id = $1")
            .bind(id)
            .bind(linked)
            .bind(json!({ "cols": 16, "blocks": [{ "kind": "socials" }] }))
            .execute(&s.db)
            .await
            .unwrap();
        assert!(said(FLAG).await.unwrap(), "a socials block with links shows");
        sqlx::query("UPDATE users SET about_draft = about_published, about_published = NULL WHERE id = $1").bind(id).execute(&s.db).await.unwrap();
        assert!(!said(FLAG).await.unwrap(), "a draft is the owner's alone");
        sqlx::query("DELETE FROM users WHERE id = $1").bind(id).execute(&s.db).await.unwrap();
    }

    fn files() -> Files {
        let mut have = HashMap::new();
        have.insert(7, ("image".to_owned(), "image/png".to_owned()));
        have.insert(9, ("video".to_owned(), "video/mp4".to_owned()));
        have
    }

    fn block(kind: &str) -> Block {
        Block { kind: kind.to_owned(), col: 1, row: 1, w: 10, h: 1, ..Block::default() }
    }

    fn at(kind: &str, id: &str, col: i64, row: i64, w: i64, h: i64) -> Block {
        Block { kind: kind.to_owned(), id: id.to_owned(), col, row, w, h, ..Block::default() }
    }

    fn rects(blocks: &[Block]) -> Vec<(i64, i64, i64, i64)> {
        blocks.iter().map(|b| (b.col, b.row, b.w, b.h)).collect()
    }

    fn old_files() -> Files {
        let mut have = files();
        have.insert(8, ("sound".to_owned(), "audio/mpeg".to_owned()));
        have
    }

    #[test]
    fn every_old_kind_keeps_its_fields() {
        let have = old_files();
        let mut panel = block("panel");
        panel.title = "join".into();
        panel.md = "**hi**".into();
        panel.file = 7;
        panel.label = "discord".into();
        panel.link = "https://discord.gg/wolf".into();
        let kept = clean(&panel, &have, true).unwrap();
        assert_eq!((kept.title.as_str(), kept.md.as_str(), kept.file, kept.label.as_str(), kept.link.as_str()), ("join", "**hi**", 7, "discord", "https://discord.gg/wolf"));
        let mut gallery = block("gallery");
        gallery.items = vec![Item { file: 7, label: "rig".into(), href: "https://example.com".into() }, Item { file: 9, label: "clip".into(), href: String::new() }];
        assert_eq!(clean(&gallery, &have, true).unwrap_err().message(), "that file is a different kind");
        let loose = clean(&gallery, &have, false).unwrap();
        assert_eq!(loose.items.iter().map(|i| i.file).collect::<Vec<_>>(), vec![7, 0]);
        let mut buttons = block("buttons");
        buttons.items = vec![Item { file: 7, label: "twitch".into(), href: "https://twitch.tv/x".into() }];
        assert_eq!(clean(&buttons, &have, true).unwrap().items[0], Item { file: 0, label: "twitch".into(), href: "https://twitch.tv/x".into() });
        buttons.items = (0..13).map(|_| Item::default()).collect();
        assert_eq!(clean(&buttons, &have, true).unwrap_err().message(), "12 items in a block at most");
        let mut schedule = block("schedule");
        schedule.days = vec!["  chill\r\nzone\tnight  ".into(), String::new(), "x".repeat(900)];
        let kept = clean(&schedule, &have, true).unwrap();
        assert_eq!((kept.days.len(), kept.days[0].as_str(), kept.days[2].chars().count()), (DAYS, "chill\nzone night", DAY_MAX));
        let mut clip = block("clip");
        clip.file = 9;
        assert_eq!((clean(&clip, &have, true).unwrap().file, clean(&clip, &have, true).unwrap().video), (9, false));
        clip.file = 7;
        assert_eq!(clean(&clip, &have, true).unwrap_err().message(), "that file is a different kind");
        let mut sound = block("sound");
        sound.file = 8;
        assert_eq!(clean(&sound, &have, true).unwrap().file, 8);
        let mut stats = block("stats");
        stats.socials = true;
        assert!(clean(&stats, &have, true).unwrap().socials);
        let mut quote = block("quote");
        quote.md = "be kind".into();
        quote.sub = "me".into();
        let kept = clean(&quote, &have, true).unwrap();
        assert_eq!((kept.md.as_str(), kept.sub.as_str()), ("be kind", "me"));
        let mut divider = block("divider");
        divider.title = "more".into();
        divider.md = "dropped".into();
        let kept = clean(&divider, &have, true).unwrap();
        assert_eq!((kept.title.as_str(), kept.md.as_str(), kept.fill.as_str()), ("more", "", "none"));
        let mut text = block("text");
        text.items = vec![Item::default()];
        text.days = vec!["x".into()];
        text.label = "x".into();
        let kept = clean(&text, &have, true).unwrap();
        assert!(kept.items.is_empty() && kept.days.is_empty() && kept.label.is_empty());
    }

    #[test]
    fn saving_a_page_of_every_kind_keeps_every_file() {
        let mut have = old_files();
        for (id, kind, mime) in [(20, "image", "image/png"), (21, "image", "image/png"), (22, "image", "image/png"), (23, "video", "video/mp4"), (24, "sound", "audio/mpeg"), (25, "image", "image/png"), (26, "image", "image/png")] {
            have.insert(id, (kind.to_owned(), mime.to_owned()));
        }
        let page = json!({ "cols": 16, "blocks": [
            { "id": "a", "kind": "heading", "title": "wolf", "fill": "image", "bg": 25, "col": 1, "row": 1, "w": 16, "h": 2 },
            { "id": "b", "kind": "text", "md": "hi", "col": 1, "row": 3, "w": 4, "h": 2 },
            { "id": "c", "kind": "panel", "title": "p", "file": 20, "fill": "image", "bg": 26, "col": 5, "row": 3, "w": 4, "h": 3 },
            { "id": "d", "kind": "image", "file": 7, "col": 9, "row": 3, "w": 4, "h": 3 },
            { "id": "e", "kind": "gallery", "items": [{ "file": 21, "label": "x" }, { "file": 22 }], "col": 13, "row": 3, "w": 4, "h": 3 },
            { "id": "f", "kind": "buttons", "items": [{ "label": "twitch", "href": "https://twitch.tv/x" }], "col": 1, "row": 6, "w": 4, "h": 2 },
            { "id": "g", "kind": "socials", "col": 5, "row": 6, "w": 4, "h": 1 },
            { "id": "h", "kind": "schedule", "days": ["mon", "", "", "", "", "", ""], "col": 9, "row": 6, "w": 4, "h": 3 },
            { "id": "i", "kind": "clip", "file": 23, "col": 13, "row": 6, "w": 4, "h": 3 },
            { "id": "j", "kind": "sound", "file": 24, "col": 1, "row": 9, "w": 4, "h": 1 },
            { "id": "k", "kind": "stats", "socials": true, "col": 5, "row": 9, "w": 4, "h": 1 },
            { "id": "l", "kind": "quote", "md": "q", "sub": "me", "col": 9, "row": 9, "w": 4, "h": 2 },
            { "id": "m", "kind": "divider", "title": "more", "col": 13, "row": 9, "w": 4, "h": 1 }
        ] });
        let body: DraftBody = serde_json::from_value(page).unwrap();
        let doc = draft_doc(body, &have).unwrap();
        assert_eq!(doc.blocks.len(), KINDS.len());
        let stored: Doc = serde_json::from_value(serde_json::to_value(&doc).unwrap()).unwrap();
        let mut kept: Vec<i64> = files_of(&stored.blocks).collect();
        kept.sort_unstable();
        assert_eq!(kept, vec![7, 20, 21, 22, 23, 24, 25, 26]);
        let read = read_doc(&stored, &have);
        assert_eq!(read.blocks.iter().map(|b| b.kind.as_str()).collect::<Vec<_>>(), KINDS.to_vec());
        let mut again: Vec<i64> = files_of(&read.blocks).collect();
        again.sort_unstable();
        assert_eq!(again, kept);
    }

    #[test]
    fn a_stored_doc_without_columns_still_keeps_its_files() {
        let doc: Doc = serde_json::from_value(json!({ "blocks": [{ "id": "a", "kind": "gallery", "items": [{ "file": 21 }] }, { "id": "b", "kind": "sound", "file": 24 }] })).unwrap();
        let mut kept: Vec<i64> = files_of(&doc.blocks).collect();
        kept.sort_unstable();
        assert_eq!(kept, vec![21, 24]);
    }

    #[test]
    fn old_blank_blocks_are_left_out_and_gallery_files_are_kept() {
        assert!(blank(&block("gallery"), 0));
        assert!(blank(&block("quote"), 0));
        assert!(blank(&block("sound"), 0));
        assert!(!blank(&block("stats"), 0));
        assert!(!blank(&block("divider"), 0));
        let mut buttons = block("buttons");
        buttons.items = vec![Item { label: " ".into(), ..Item::default() }];
        assert!(blank(&buttons, 0));
        buttons.items[0].label = "twitch".into();
        assert!(!blank(&buttons, 0));
        let mut gallery = block("gallery");
        gallery.items = vec![Item { file: 7, ..Item::default() }, Item { file: 11, ..Item::default() }];
        gallery.bg = 5;
        assert_eq!(files_of(&[gallery]).collect::<Vec<_>>(), vec![5, 7, 11]);
    }

    #[test]
    fn an_old_wire_block_round_trips_and_new_blocks_stay_lean() {
        let old: Block = serde_json::from_value(json!({ "id": "g", "kind": "gallery", "col": 1, "row": 1, "w": 4, "h": 3, "items": [{ "file": 7, "label": "rig" }] })).unwrap();
        let wire = serde_json::to_value(&old).unwrap();
        assert_eq!(wire["items"][0]["file"], json!(7));
        let lean = serde_json::to_value(block("text")).unwrap();
        for key in ["label", "link", "socials", "items", "days", "span"] {
            assert!(lean.get(key).is_none(), "{key}");
        }
    }

    #[test]
    fn a_ten_column_page_is_read_at_sixteen() {
        let have = files();
        let old: Doc = serde_json::from_value(json!({ "v": 3, "blocks": [
            { "id": "a", "kind": "text", "md": "hi", "col": 1, "row": 1, "w": 10, "h": 2 },
            { "id": "b", "kind": "image", "file": 7, "col": 1, "row": 3, "w": 5, "h": 5 },
            { "id": "c", "kind": "quote", "md": "q", "col": 6, "row": 3, "w": 5, "h": 5 }
        ] }))
        .unwrap();
        let page = read_doc(&old, &have);
        assert_eq!(page.cols, NEW_COLS);
        assert_eq!(rects(&page.blocks), vec![(1, 1, 16, 3), (1, 4, 8, 8), (9, 4, 8, 8)]);
        let ten: Doc = serde_json::from_value(json!({ "cols": 10, "blocks": [{ "id": "a", "kind": "divider", "col": 6, "row": 1, "w": 5, "h": 1 }] })).unwrap();
        assert_eq!(rects(&read_doc(&ten, &have).blocks), vec![(9, 1, 8, 2)]);
    }

    #[test]
    fn rescaling_a_ten_column_page_keeps_every_block() {
        let have = files();
        let old: Doc = serde_json::from_value(json!({ "blocks": [
            { "id": "img", "kind": "image", "file": 7, "col": 2, "row": 2, "w": 6, "h": 5 },
            { "id": "head", "kind": "heading", "title": "hi", "col": 3, "row": 27, "w": 5, "h": 5 },
            { "id": "gal", "kind": "gallery", "items": [{ "file": 7 }], "col": 4, "row": 36, "w": 6, "h": 20 },
            { "id": "clip", "kind": "clip", "file": 9, "col": 5, "row": 62, "w": 5, "h": 20 },
            { "id": "txt", "kind": "text", "md": "hi", "col": 2, "row": 66, "w": 3, "h": 20 },
            { "id": "pan", "kind": "panel", "file": 7, "col": 2, "row": 97, "w": 1, "h": 3 }
        ] }))
        .unwrap();
        let page = read_doc(&old, &have);
        assert_eq!(page.cols, NEW_COLS);
        let ids: Vec<&str> = page.blocks.iter().map(|b| b.id.as_str()).collect();
        assert_eq!(ids, vec!["img", "head", "gal", "clip", "txt", "pan"]);
        for b in &page.blocks {
            assert!(on_grid(b, page.cols), "off grid: {:?}", (b.id.as_str(), b.col, b.row, b.w, b.h));
        }
        for (i, a) in page.blocks.iter().enumerate() {
            for b in &page.blocks[i + 1..] {
                assert!(
                    a.row + a.h <= b.row || b.row + b.h <= a.row || a.col + a.w <= b.col || b.col + b.w <= a.col,
                    "overlap: {:?} vs {:?}",
                    (a.id.as_str(), a.col, a.row, a.w, a.h),
                    (b.id.as_str(), b.col, b.row, b.w, b.h)
                );
            }
        }
    }

    #[test]
    fn rounding_in_a_rescale_never_stacks_blocks() {
        let have = files();
        let old: Doc = serde_json::from_value(json!({ "blocks": [
            { "id": "a", "kind": "divider", "col": 2, "row": 1, "w": 1, "h": 1 },
            { "id": "b", "kind": "divider", "col": 3, "row": 1, "w": 1, "h": 1 }
        ] }))
        .unwrap();
        let page = read_doc(&old, &have);
        assert_eq!(page.blocks.len(), 2);
        let (a, b) = (&page.blocks[0], &page.blocks[1]);
        assert!(b.row < 4, "pushed to the bottom: {:?}", rects(&page.blocks));
        assert!(a.row + a.h <= b.row || b.row + b.h <= a.row || a.col + a.w <= b.col || b.col + b.w <= a.col);
        let small: Doc = serde_json::from_value(json!({ "cols": 8, "blocks": [{ "id": "a", "kind": "heading", "title": "x" }] })).unwrap();
        let page = read_doc(&small, &have);
        assert_eq!((page.cols, page.blocks[0].w), (8, 8));
    }

    #[test]
    fn a_span_page_flows_then_reads_at_sixteen() {
        let have = files();
        let old: Doc = serde_json::from_value(json!({ "v": 2, "blocks": [
            { "id": "a", "kind": "heading", "title": "wolf" },
            { "id": "b", "kind": "image", "file": 7, "span": 6 },
            { "id": "c", "kind": "socials", "span": 6 }
        ] }))
        .unwrap();
        let page = read_doc(&old, &have);
        assert_eq!(page.cols, NEW_COLS);
        assert_eq!(page.blocks.iter().map(|b| b.kind.as_str()).collect::<Vec<_>>(), vec!["heading", "image", "socials"]);
        let r = rects(&page.blocks);
        assert_eq!((r[0].0, r[0].2), (1, 16));
        assert_eq!((r[1].0, r[1].2, r[2].0, r[2].2), (1, 8, 9, 8));
        assert!(r[1].1 > r[0].1 && r[1].1 == r[2].1);
    }

    fn published(blocks: Vec<Block>) -> Published {
        Published { cols: 16, blocks, row: None, have: Files::new(), socials: Vec::new() }
    }

    #[test]
    fn only_a_page_with_blocks_has_a_layout() {
        assert_eq!(published(Vec::new()).layout(), None);
        let one = published(vec![at("text", "a", 1, 1, 4, 2)]).layout().unwrap();
        let moved = published(vec![at("text", "a", 2, 1, 4, 2)]).layout().unwrap();
        assert_ne!(one, moved);
        let mut wider = published(vec![at("text", "a", 1, 1, 4, 2)]);
        wider.cols = 32;
        assert_ne!(wider.layout().unwrap(), one);
    }

    #[test]
    fn blank_blocks_are_left_out() {
        assert!(blank(&block("text"), 0));
        assert!(blank(&block("image"), 0));
        assert!(blank(&block("socials"), 0));
        assert!(!blank(&block("socials"), 2));
        let mut words = block("text");
        words.md = "hi".into();
        assert!(!blank(&words, 0));
        let mut picture = block("image");
        picture.file = 7;
        assert!(!blank(&picture, 0));
    }

    fn shown(blocks: &[Block]) -> (Vec<Shown<'_>>, bool) {
        let drawn = draw(&blocks.iter().map(|b| b.md.clone()).collect::<Vec<_>>());
        (super::shown(blocks, &drawn), drawn.cut)
    }

    fn letters(html: &str) -> String {
        let mut out = String::new();
        let mut tag = false;
        for c in html.chars() {
            match c {
                '<' => tag = true,
                '>' if tag => tag = false,
                _ if !tag => out.push(c),
                _ => {}
            }
        }
        assert!(!tag, "a tag is cut");
        out.replace("&lt;", "<").replace("&gt;", ">").replace("&amp;", "&")
    }

    fn texts(mds: &[String]) -> Vec<Block> {
        mds.iter().map(|md| Block { md: body(md), ..block("text") }).collect()
    }

    fn filled(unit: &str) -> String {
        unit.chars().cycle().take(MD_MAX).collect()
    }

    fn same(page: &[Block], want: &str) {
        let got = letters(&shown(page).0[0].html);
        let start: String = want.chars().take(12).collect();
        assert!(got == want, "{start:?}: visitors get {} of {} letters", got.chars().count(), want.chars().count());
    }

    #[test]
    fn visitors_get_every_letter_the_editor_takes() {
        for unit in ["ก", "あ", "д", "a", "&", "🐺", "สวัสดีครับยินดีต้อนรับ"] {
            let page = texts(&[filled(unit)]);
            same(&page, &page[0].md);
        }
        for unit in ["Hello there, wolf.\n\n", "a\n\n", ">a\nb\n", "- ab\n1. b\n", "こんにちは。\n今日は配信をします。\n\n"] {
            let page = texts(&[filled(unit)]);
            let want = page[0].md.lines().map(|l| l.trim_start_matches(['>', '-', ' ']).trim_start_matches("1. ")).collect::<String>();
            same(&page, &want);
        }
        let link = format!("http://b/{} ", "🐺".repeat(40));
        let page = texts(&[filled(&link)]);
        same(&page, &page[0].md);
        let ten = texts(&vec![filled("д"); 10]);
        assert!(shown(&ten).0.iter().all(|b| letters(&b.html).chars().count() == MD_MAX));
    }

    #[test]
    fn a_stuffed_page_stays_as_light_as_it_was() {
        for unit in ["a\n\n", "*a* ", "あ", "**あ** _い_ ", "https://a.example/b ", "&"] {
            for n in [12, 30, 60] {
                let page = texts(&vec![filled(unit); n]);
                let html: Vec<String> = shown(&page).0.into_iter().map(|b| b.html).collect();
                let bytes: usize = html.iter().map(String::len).sum();
                assert!(bytes <= 300_000.max(n * 10_000) + n * 100, "{unit} {n} {bytes}");
                for one in &html {
                    assert!(one.len() >= 9_900, "{unit} {n}");
                    assert!(!letters(one).is_empty());
                    assert_eq!(one.matches("</").count(), one.matches('<').count() / 2, "{unit} {n}");
                }
            }
        }
        let mut mixed = texts(&vec![filled("あ"); 40]);
        mixed.extend(texts(&["short".to_owned()]));
        assert_eq!(shown(&mixed).0[40].html, "<p>short</p>");
    }

    #[test]
    fn a_page_says_when_visitors_get_a_part() {
        for letter in ["あ", "д", "🐺", "a"] {
            let tags = "<p></p>".len();
            let full = MD_MAX * letter.len() + tags;
            let blocks = PAGE_HTML_MAX.div_ceil(full);
            let used = (blocks - 1) * full + tags;
            let fits = (PAGE_HTML_MAX - used) / letter.len();
            let page = |last: usize| {
                let mut mds = vec![letter.repeat(MD_MAX); blocks - 1];
                mds.push(letter.repeat(last));
                texts(&mds)
            };
            for last in [fits - 1, fits] {
                let page = page(last);
                let (blocks, cut) = shown(&page);
                assert!(!cut, "{letter} {last}");
                assert!(blocks.iter().all(|b| b.html == format!("<p>{}</p>", b.block.md)), "{letter} {last}");
            }
            let over = page(fits + 1);
            let (blocks, cut) = shown(&over);
            assert!(cut, "{letter}");
            assert!(blocks.iter().any(|b| b.html.ends_with("…</p>")), "{letter}");
            for b in &blocks {
                let got = letters(&b.html);
                let whole = got == b.block.md;
                assert!(whole || b.block.md.starts_with(got.strip_suffix('…').unwrap()), "{letter}");
            }
        }
        let nameless = texts(&[filled("[](https://ru.wikipedia.org/wiki/Привет) ")]);
        let (blocks, cut) = shown(&nameless);
        assert!(cut && blocks[0].html.ends_with("</a>…</p>"));
    }

    #[test]
    fn a_new_grid_is_sixteen_columns() {
        assert_eq!((NEW_COLS, rows_max(NEW_COLS), h_max(NEW_COLS)), (16, 160, 32));
    }

    #[test]
    fn the_presets_match_the_frontend() {
        let ts = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/../frontend/src/infra/about-shape.ts")).unwrap();
        let line = ts.lines().find(|l| l.starts_with("export const GRID_PRESETS")).unwrap();
        let inner = &line[line.find('{').unwrap() + 1..line.find('}').unwrap()];
        let theirs: Vec<(String, i64)> = inner
            .split(',')
            .map(|pair| {
                let (k, v) = pair.split_once(':').unwrap();
                (k.trim().to_owned(), v.trim().parse().unwrap())
            })
            .collect();
        let ours: Vec<(String, i64)> = GRID_PRESETS.iter().map(|(k, v)| ((*k).to_owned(), *v)).collect();
        assert_eq!(theirs, ours);
    }

    #[test]
    fn caps_scale_with_the_columns() {
        assert_eq!((rows_max(32), h_max(32)), (320, 64));
        assert_eq!((rows_max(8), h_max(8)), (80, 16));
        assert_eq!((rows_max(16), h_max(16)), (160, 32));
        let have = files();
        assert!(clean_all(&[at("text", "a", 1, 318, 2, 3)], &have, 32).is_ok());
        assert_eq!(clean_all(&[at("text", "a", 1, 319, 2, 3)], &have, 32).unwrap_err().message(), "block off the grid");
        assert!(clean_all(&[at("text", "a", 1, 78, 2, 3)], &have, 8).is_ok());
        assert_eq!(clean_all(&[at("text", "a", 1, 79, 2, 3)], &have, 8).unwrap_err().message(), "block off the grid");
        assert!(clean_all(&[at("text", "a", 1, 1, 2, 64)], &have, 32).is_ok());
        assert_eq!(clean_all(&[at("text", "a", 1, 1, 2, 65)], &have, 32).unwrap_err().message(), "block off the grid");
    }

    #[test]
    fn a_wide_grid_takes_blocks_to_its_edge() {
        let have = files();
        assert_eq!(rects(&clean_all(&[at("text", "a", 30, 1, 3, 1)], &have, 32).unwrap()), vec![(30, 1, 3, 1)]);
        assert_eq!(clean_all(&[at("text", "a", 31, 1, 3, 1)], &have, 32).unwrap_err().message(), "block off the grid");
        assert_eq!(clean_all(&[at("text", "a", 7, 1, 3, 1)], &have, 8).unwrap_err().message(), "block off the grid");
        let clash = [at("text", "a", 1, 1, 4, 2), at("text", "b", 4, 2, 3, 1)];
        assert_eq!(clean_all(&clash, &have, 16).unwrap_err().message(), "blocks overlap");
        let many: Vec<Block> = (0..=BLOCKS_MAX).map(|i| at("socials", "", 1, i64::try_from(i).unwrap() + 1, 1, 1)).collect();
        assert_eq!(clean_all(&many, &have, 32).unwrap_err().message(), "60 blocks at most");
    }

    #[test]
    fn only_a_preset_is_a_grid() {
        let have = files();
        for cols in [8, 16, 32] {
            assert!(clean_all(&[at("text", "a", 1, 1, 2, 2)], &have, cols).is_ok(), "{cols}");
        }
        for cols in [0, -1, 10, 12, 64] {
            assert_eq!(clean_all(&[at("text", "a", 1, 1, 2, 2)], &have, cols).unwrap_err().message(), "bad grid size", "{cols}");
        }
    }

    #[test]
    fn a_save_takes_a_preset_grid() {
        let have = files();
        assert!(serde_json::from_value::<DraftBody>(json!({ "blocks": [] })).is_err());
        let body: DraftBody = serde_json::from_value(json!({ "cols": 16, "blocks": [{ "id": "a", "kind": "text", "col": 1, "row": 1, "w": 17, "h": 2 }] })).unwrap();
        assert_eq!(draft_doc(body, &have).unwrap_err().message(), "block off the grid");
        let body: DraftBody = serde_json::from_value(json!({ "cols": 10, "blocks": [] })).unwrap();
        assert_eq!(draft_doc(body, &have).unwrap_err().message(), "bad grid size");
        let body: DraftBody = serde_json::from_value(json!({ "cols": 32, "blocks": [{ "id": "a", "kind": "text", "col": 1, "row": 1, "w": 32, "h": 2 }] })).unwrap();
        let doc = draft_doc(body, &have).unwrap();
        assert_eq!(doc.cols, 32);
        let body: DraftBody = serde_json::from_value(json!({ "cols": 12, "blocks": [] })).unwrap();
        assert_eq!(draft_doc(body, &have).unwrap_err().message(), "bad grid size");
    }

    #[test]
    fn a_stored_page_keeps_its_columns() {
        let have = files();
        assert_eq!(empty_page().cols, NEW_COLS);
        assert_eq!(read_doc(&serde_json::from_value::<Doc>(json!({ "blocks": [] })).unwrap(), &have).cols, NEW_COLS);
        let wide: Doc = serde_json::from_value(json!({ "cols": 32, "blocks": [{ "id": "a", "kind": "text", "col": 30, "row": 1, "w": 3, "h": 2 }] })).unwrap();
        let page = read_doc(&wide, &have);
        assert_eq!((page.cols, rects(&page.blocks)), (32, vec![(30, 1, 3, 2)]));
    }

    #[test]
    fn a_doc_without_phone_cols_is_two_columns_and_stays_untouched() {
        let have = files();
        let raw = json!({ "cols": 16, "blocks": [{ "id": "a", "kind": "text", "col": 1, "row": 1, "w": 4, "h": 2 }] });
        let doc: Doc = serde_json::from_value(raw).unwrap();
        assert_eq!(doc.pcols, None);
        let page = read_doc(&doc, &have);
        assert_eq!(page.pcols, PHONE_COLS);
        let back = serde_json::to_value(doc_of(page)).unwrap();
        assert!(back.get("pcols").is_none());
    }

    #[test]
    fn phone_cols_save_publish_and_reject_bad_sizes() {
        let have = files();
        for (n, kept) in [(1, Some(1)), (2, None), (3, Some(3))] {
            let body: DraftBody = serde_json::from_value(json!({ "cols": 16, "pcols": n, "blocks": [] })).unwrap();
            let doc = draft_doc(body, &have).unwrap();
            assert_eq!(doc.pcols, kept, "{n}");
            let page = read_doc(&doc, &have);
            assert_eq!(page.pcols, n);
            let published: Doc = serde_json::from_value(serde_json::to_value(doc_of(page.clone())).unwrap()).unwrap();
            assert_eq!(read_doc(&published, &have), page);
        }
        let body: DraftBody = serde_json::from_value(json!({ "cols": 16, "blocks": [] })).unwrap();
        assert_eq!(draft_doc(body, &have).unwrap().pcols, None);
        for n in [0, -1, 4, 16] {
            let body: DraftBody = serde_json::from_value(json!({ "cols": 16, "pcols": n, "blocks": [] })).unwrap();
            assert_eq!(draft_doc(body, &have).unwrap_err().message(), "bad phone grid size", "{n}");
        }
        let odd: Doc = serde_json::from_value(json!({ "cols": 16, "pcols": 9, "blocks": [] })).unwrap();
        assert_eq!(read_doc(&odd, &have).pcols, PHONE_COLS);
        for n in [0, 10, 12, 99] {
            let odd: Doc = serde_json::from_value(json!({ "cols": n, "blocks": [] })).unwrap();
            assert_eq!(read_doc(&odd, &have).cols, NEW_COLS, "{n}");
        }
    }

    #[test]
    fn publishing_keeps_the_columns() {
        let have = files();
        let draft = Doc { cols: 32, pcols: None, blocks: vec![at("text", "a", 30, 1, 3, 2)] };
        let published = doc_of(read_doc(&draft, &have));
        let stored: Doc = serde_json::from_value(serde_json::to_value(&published).unwrap()).unwrap();
        assert_eq!(stored.cols, 32);
        assert_eq!(read_doc(&stored, &have), read_doc(&draft, &have));
    }

    #[test]
    fn a_saved_page_must_sit_on_the_grid_without_overlaps() {
        let have = files();
        let ok = clean_all(&[at("text", "a", 1, 1, 15, 2), at("socials", "b", 16, 1, 1, 1), at("image", "c", 3, 159, 8, 2)], &have, NEW_COLS).unwrap();
        assert_eq!(rects(&ok), vec![(1, 1, 15, 2), (16, 1, 1, 1), (3, 159, 8, 2)]);
        for b in [
            at("text", "x", 0, 1, 2, 2),
            at("text", "x", 1, 0, 2, 2),
            at("text", "x", 15, 1, 3, 1),
            at("text", "x", 1, 1, 0, 1),
            at("text", "x", 1, 1, 2, 0),
            at("text", "x", 1, 1, 2, 33),
            at("text", "x", 1, 160, 2, 2),
            at("text", "x", 1, 1, 17, 1),
        ] {
            assert_eq!(clean_all(std::slice::from_ref(&b), &have, NEW_COLS).unwrap_err().message(), "block off the grid", "{:?}", rects(&[b]));
        }
        let clash = [at("text", "a", 1, 1, 4, 2), at("text", "b", 4, 2, 3, 1)];
        assert_eq!(clean_all(&clash, &have, NEW_COLS).unwrap_err().message(), "blocks overlap");
        let side = [at("text", "a", 1, 1, 4, 2), at("text", "b", 5, 2, 3, 1), at("text", "c", 1, 3, 4, 1)];
        assert!(clean_all(&side, &have, NEW_COLS).is_ok());
        let many: Vec<Block> = (0..=BLOCKS_MAX).map(|i| at("socials", "", 1, i64::try_from(i).unwrap() + 1, 1, 1)).collect();
        assert_eq!(clean_all(&many, &have, NEW_COLS).unwrap_err().message(), "60 blocks at most");
        let sixty: Vec<Block> = (0..BLOCKS_MAX).map(|i| at("socials", "", 1, i64::try_from(i).unwrap() + 1, 1, 1)).collect();
        assert_eq!(clean_all(&sixty, &have, NEW_COLS).unwrap().len(), BLOCKS_MAX);
    }

    #[test]
    fn a_stored_page_that_clashes_moves_down_instead_of_dropping() {
        let have = files();
        let out = normalize(&[at("text", "a", 1, 1, 4, 2), at("text", "b", 2, 2, 3, 3), at("text", "c", 15, 1, 5, 1), at("text", "d", 1, 0, 2, 40)], &have, NEW_COLS);
        assert_eq!(rects(&out), vec![(1, 1, 4, 2), (2, 3, 3, 3), (12, 1, 5, 1), (1, 6, 2, 32)]);
        assert_eq!(rects(&normalize(&[at("socials", "a", 4, 7, 2, 1)], &have, NEW_COLS)), vec![(4, 7, 2, 1)]);
    }

    #[test]
    fn a_block_keeps_only_what_its_kind_has() {
        let have = files();
        let mut text = block("text");
        text.md = "**hi**".into();
        text.title = "dropped".into();
        text.file = 7;
        text.phone = "tablet".into();
        text.accent = "#FF00AA".into();
        let kept = clean(&text, &have, true).unwrap();
        assert_eq!((kept.phone.as_str(), kept.fill.as_str(), kept.accent.as_str()), ("full", "card", "#ff00aa"));
        assert_eq!(rects(std::slice::from_ref(&kept)), vec![(1, 1, 10, 1)]);
        assert_eq!((kept.title.as_str(), kept.file, kept.md.as_str()), ("", 0, "**hi**"));
        let mut heading = block("heading");
        heading.title = "wolf".into();
        heading.md = "dropped".into();
        heading.file = 7;
        let kept = clean(&heading, &have, true).unwrap();
        assert_eq!((kept.title.as_str(), kept.md.as_str(), kept.file), ("wolf", "", 0));
        let mut image = block("image");
        image.file = 7;
        image.sub = "dropped".into();
        let kept = clean(&image, &have, true).unwrap();
        assert_eq!((kept.file, kept.sub.as_str()), (7, ""));
    }

    #[test]
    fn colors_are_kept_as_lowercase_hex_and_anything_else_is_refused() {
        let have = files();
        let mut heading = block("heading");
        heading.paint = " #0A0B0C ".into();
        heading.ink = "#ffffff".into();
        heading.edge = "#123abc".into();
        heading.tint = "#FF00AA".into();
        heading.from = "#000000".into();
        heading.to = "#abcdef".into();
        let kept = clean(&heading, &have, true).unwrap();
        assert_eq!(
            [kept.paint.as_str(), kept.ink.as_str(), kept.edge.as_str(), kept.tint.as_str(), kept.from.as_str(), kept.to.as_str()],
            ["#0a0b0c", "#ffffff", "#123abc", "#ff00aa", "#000000", "#abcdef"]
        );
        assert_eq!(clean(&block("text"), &have, true).unwrap().paint, "");
        for raw in ["red", "#fff", "123456", "#12345g", "#1234567", "url(x)", "#ff00aa;color:red"] {
            for field in 0..7 {
                let mut b = block("heading");
                let slot = match field {
                    0 => &mut b.accent,
                    1 => &mut b.paint,
                    2 => &mut b.ink,
                    3 => &mut b.edge,
                    4 => &mut b.tint,
                    5 => &mut b.from,
                    _ => &mut b.to,
                };
                *slot = raw.into();
                let want = if field == 3 { "not a color. it needs to be #rrggbb or #rrggbbaa" } else { "not a color. it needs to be #rrggbb" };
                assert_eq!(clean(&b, &have, true).unwrap_err().message(), want);
                let loose = clean(&b, &have, false).unwrap();
                assert!([loose.accent, loose.paint, loose.ink, loose.edge, loose.tint, loose.from, loose.to].iter().all(String::is_empty));
            }
        }
        for raw in ["transparent", "#12345678", "#123456aa"] {
            for field in [0, 1, 2, 4, 5, 6] {
                let mut b = block("heading");
                let slot = match field {
                    0 => &mut b.accent,
                    1 => &mut b.paint,
                    2 => &mut b.ink,
                    4 => &mut b.tint,
                    5 => &mut b.from,
                    _ => &mut b.to,
                };
                *slot = raw.into();
                assert_eq!(clean(&b, &have, true).unwrap_err().message(), "not a color. it needs to be #rrggbb");
            }
        }
    }

    #[test]
    fn the_border_color_can_be_see_through() {
        let have = files();
        for (raw, want) in [
            ("#123ABC80", "#123abc80"),
            (" #123abc80 ", "#123abc80"),
            ("#123abcFF", "#123abc"),
            ("#123abc00", "transparent"),
            ("transparent", "transparent"),
            (" TRANSPARENT ", "transparent"),
            ("#ABCDEF", "#abcdef"),
            ("", ""),
        ] {
            let mut b = block("heading");
            b.edge = raw.into();
            assert_eq!(clean(&b, &have, true).unwrap().edge, want, "{raw}");
            assert_eq!(clean(&b, &have, false).unwrap().edge, want, "{raw}");
        }
        for raw in ["#123abc8", "#123abc800", "#12345g80", "transparentx", "none", "rgba(0,0,0,0)"] {
            let mut b = block("heading");
            b.edge = raw.into();
            assert_eq!(clean(&b, &have, true).unwrap_err().message(), "not a color. it needs to be #rrggbb or #rrggbbaa", "{raw}");
            assert_eq!(clean(&b, &have, false).unwrap().edge, "", "{raw}");
        }
        let mut b = at("text", "bedge", 1, 1, 4, 2);
        b.edge = "#123abc80".into();
        let back: Block = serde_json::from_value(serde_json::to_value(clean(&b, &have, true).unwrap()).unwrap()).unwrap();
        assert_eq!(normalize(&[back], &have, NEW_COLS)[0].edge, "#123abc80");
    }

    #[test]
    fn text_keeps_a_vertical_align_and_a_padding() {
        let have = files();
        let old: Block = serde_json::from_value(json!({ "id": "bold", "kind": "text", "col": 1, "row": 1, "w": 4, "h": 2, "md": "hi" })).unwrap();
        assert_eq!((old.valign.as_str(), old.pad), ("", None));
        let kept = normalize(std::slice::from_ref(&old), &have, NEW_COLS);
        assert_eq!((kept[0].valign.as_str(), kept[0].pad), ("middle", Some(PAD_DEFAULT)));
        let strict = clean(&old, &have, true).unwrap();
        assert_eq!((strict.valign.as_str(), strict.pad), ("middle", Some(12)));
        for v in VALIGNS {
            let mut b = old.clone();
            b.valign = v.into();
            assert_eq!(clean(&b, &have, true).unwrap().valign, v);
        }
        for raw in ["center", "TOP", " top", "baseline"] {
            let mut b = old.clone();
            b.valign = raw.into();
            assert_eq!(clean(&b, &have, true).unwrap_err().message(), "bad vertical align. one of top, middle, bottom", "{raw}");
            assert_eq!(clean(&b, &have, false).unwrap().valign, "middle", "{raw}");
        }
        for n in [0, 4, 13, PAD_MAX] {
            let mut b = old.clone();
            b.pad = Some(n);
            assert_eq!(clean(&b, &have, true).unwrap().pad, Some(n));
        }
        for (n, want) in [(-1, 0), (49, PAD_MAX), (i64::MAX, PAD_MAX), (i64::MIN, 0)] {
            let mut b = old.clone();
            b.pad = Some(n);
            assert_eq!(clean(&b, &have, true).unwrap_err().message(), "padding is 0 to 48", "{n}");
            assert_eq!(clean(&b, &have, false).unwrap().pad, Some(want), "{n}");
        }
        let mut b = old.clone();
        b.valign = "bottom".into();
        b.pad = Some(32);
        let saved = clean_all(&[b], &have, NEW_COLS).unwrap();
        let out = serde_json::to_value(&saved[0]).unwrap();
        assert_eq!((&out["valign"], &out["pad"]), (&json!("bottom"), &json!(32)));
        let back: Block = serde_json::from_value(out).unwrap();
        assert_eq!(normalize(&[back], &have, NEW_COLS), saved);
        let body: DraftBody = serde_json::from_value(json!({ "cols": 16, "blocks": [{ "id": "a", "kind": "text", "col": 1, "row": 1, "w": 4, "h": 2, "valign": "top", "pad": 0 }] })).unwrap();
        let doc = draft_doc(body, &have).unwrap();
        assert_eq!((doc.blocks[0].valign.as_str(), doc.blocks[0].pad), ("top", Some(0)));
    }

    #[test]
    fn an_image_block_takes_a_picture_or_a_video() {
        let have = files();
        let mut image = block("image");
        image.file = 7;
        image.video = true;
        let pic = clean(&image, &have, true).unwrap();
        assert_eq!((pic.file, pic.video), (7, false));
        assert!(serde_json::to_value(&pic).unwrap().get("video").is_none());
        image.file = 9;
        image.video = false;
        let vid = clean(&image, &have, true).unwrap();
        assert_eq!((vid.file, vid.video), (9, true));
        assert_eq!(serde_json::to_value(&vid).unwrap()["video"], serde_json::json!(true));
        image.file = 99;
        assert_eq!(clean(&image, &have, true).unwrap_err().message(), "no such file");
        let loose = clean(&image, &have, false).unwrap();
        assert_eq!((loose.file, loose.video), (0, false));
        image.file = 0;
        image.video = true;
        assert!(!clean(&image, &have, true).unwrap().video);
    }

    #[test]
    fn a_bad_link_or_file_is_refused_when_saved() {
        let have = files();
        let mut text = block("text");
        text.href = "javascript:alert(1)".into();
        assert_eq!(clean(&text, &have, true).unwrap_err().message(), "not a link. it needs to be an http or https address");
        assert_eq!(clean(&text, &have, false).unwrap().href, "");
        let mut backed = block("heading");
        backed.fill = "image".into();
        backed.bg = 9;
        assert_eq!(clean(&backed, &have, true).unwrap_err().message(), "that file is a different kind");
        backed.bg = 99;
        assert_eq!(clean(&backed, &have, true).unwrap_err().message(), "no such file");
        assert_eq!(clean(&backed, &have, false).unwrap().bg, 0);
        assert_eq!(
            clean(&block("iframe"), &have, true).unwrap_err().message(),
            "bad kind. one of heading, text, panel, image, gallery, buttons, socials, schedule, clip, sound, stats, quote, divider"
        );
    }

    async fn answered(err: ApiError) -> (StatusCode, Value) {
        let res = err.into_response();
        let status = res.status();
        (status, serde_json::from_slice(&axum::body::to_bytes(res.into_body(), usize::MAX).await.unwrap()).unwrap())
    }

    #[tokio::test]
    async fn a_refusal_names_the_block_it_is_about() {
        let have = files();
        let link = "not a link. it needs to be an http or https address";
        let color = "not a color. it needs to be #rrggbb";
        let kinds = format!("bad kind. one of {}", KINDS.join(", "));
        type Spoil = fn(&mut Block);
        let reasons: [(&str, &str, Spoil); 13] = [
            ("text", link, |b| b.href = "https://xn--a.example/".into()),
            ("panel", link, |b| b.link = "ftp://shop.example/".into()),
            ("buttons", link, |b| b.items = vec![Item { file: 0, label: "fern".into(), href: "nowhere".into() }]),
            ("buttons", "12 items in a block at most", |b| b.items = vec![Item::default(); ITEMS_MAX + 1]),
            ("text", color, |b| b.paint = "red".into()),
            ("text", "not a color. it needs to be #rrggbb or #rrggbbaa", |b| b.edge = "red".into()),
            ("text", "bad vertical align. one of top, middle, bottom", |b| b.valign = "up".into()),
            ("text", "padding is 0 to 48", |b| b.pad = Some(49)),
            ("image", "no such file", |b| b.file = 99),
            ("heading", "that file is a different kind", |b| {
                b.fill = "image".into();
                b.bg = 9;
            }),
            ("text", &kinds, |b| b.kind = "iframe".into()),
            ("text", "block off the grid", |b| b.w = 99),
            ("text", "blocks overlap", |b| b.row = 9),
        ];
        for (kind, want, spoil) in reasons {
            for place in 0..4 {
                for (id, named) in [("fern-1", true), ("NOT OK", false), ("", false), ("a-name-with-17-ab", false), ("<b>", false)] {
                    let mut page: Vec<Block> = (0..4).map(|i| at("text", &format!("b{i}"), 1, 1 + i * 2, 4, 2)).collect();
                    let mut spoiled = at(kind, id, 1, 1 + place * 2, 4, 2);
                    spoil(&mut spoiled);
                    page[usize::try_from(place).unwrap()] = spoiled;
                    if want == "blocks overlap" {
                        page.insert(0, at("text", "other", 1, 9, 4, 2));
                    }
                    let (status, said) = answered(clean_all(&page, &have, NEW_COLS).unwrap_err()).await;
                    let body = if named { json!({ "error": want, "block": id }) } else { json!({ "error": want }) };
                    assert_eq!((status, said), (StatusCode::BAD_REQUEST, body), "{want} at {place} as {id:?}");
                }
            }
        }
        let twins = [at("text", "fern-1", 1, 1, 4, 2), at("text", "b1", 1, 3, 4, 2), at("text", "fern-1", 1, 5, 4, 2)];
        assert_eq!(answered(clean_all(&twins, &have, NEW_COLS).unwrap_err()).await.1, json!({ "error": "a block is on the page twice", "block": "fern-1" }));
        assert_eq!(answered(clean_all(&twins, &have, 9).unwrap_err()).await.1, json!({ "error": "bad grid size" }));
        let many: Vec<Block> = (0..=BLOCKS_MAX).map(|_| block("text")).collect();
        assert_eq!(answered(clean_all(&many, &have, NEW_COLS).unwrap_err()).await.1, json!({ "error": "60 blocks at most" }));
        let body = |id: &str| DraftBody { blocks: vec![Block { href: "nowhere".into(), ..at("text", id, 1, 1, 4, 2) }], cols: NEW_COLS, pcols: None, stamp: None, over: None };
        assert_eq!(answered(preset_doc(body("fern-1"), &have).unwrap_err()).await.1, json!({ "error": link, "block": "fern-1" }));
        assert_eq!(answered(draft_doc(body("fern-1"), &have).unwrap_err()).await.1, json!({ "error": link, "block": "fern-1" }));
        assert_eq!(answered(bad("bad draft stamp").code("odd")).await.1, json!({ "error": "bad draft stamp", "code": "odd" }));
    }

    #[test]
    fn ids_are_kept_given_or_refused_twice() {
        let have = files();
        let a = at("socials", "keep-1", 1, 1, 10, 1);
        let b = at("socials", "NOT OK", 1, 2, 10, 1);
        let out = clean_all(&[a.clone(), b], &have, NEW_COLS).unwrap();
        assert_eq!(out[0].id, "keep-1");
        assert!(good_id(&out[1].id) && out[1].id != "keep-1");
        let mut twin = a.clone();
        twin.row = 3;
        assert_eq!(clean_all(&[a.clone(), twin], &have, NEW_COLS).unwrap_err().message(), "a block is on the page twice");
        let many: Vec<Block> = (0..=BLOCKS_MAX).map(|_| block("socials")).collect();
        assert_eq!(clean_all(&many, &have, NEW_COLS).unwrap_err().message(), "60 blocks at most");
    }

    #[test]
    fn the_stored_document_reads_back_the_same() {
        let have = files();
        let mut heading = block("heading");
        heading.title = "WOLF HOURS".into();
        heading.sub = "rigs · chats · late night".into();
        heading.fill = "image".into();
        heading.bg = 7;
        let saved = clean_all(&[heading], &have, NEW_COLS).unwrap();
        let doc = serde_json::to_value(Doc { cols: NEW_COLS, pcols: None, blocks: saved.clone() }).unwrap();
        assert!(doc["blocks"][0].get("span").is_none());
        assert_eq!(doc["blocks"][0]["w"], 10);
        let back: Doc = serde_json::from_value(doc).unwrap();
        assert_eq!(normalize(&back.blocks, &have, NEW_COLS), saved);
        assert_eq!(files_of(&saved).collect::<Vec<_>>(), vec![7]);
    }

    fn preset(file: i64) -> Doc {
        Doc { cols: 16, pcols: None, blocks: vec![Block { file, ..at("image", "a", 1, 1, 2, 2) }] }
    }

    #[test]
    fn a_preset_slot_is_one_to_three() {
        assert_eq!([slot_of("1").unwrap(), slot_of("2").unwrap(), slot_of("3").unwrap()], [0, 1, 2]);
        for raw in ["0", "4", "", "x", "-1", "1.0", " 1", "99999999999999999999999"] {
            assert_eq!(slot_of(raw).unwrap_err().message(), "bad preset slot", "{raw:?}");
        }
    }

    #[test]
    fn presets_are_always_three_slots() {
        assert_eq!(slots_of(None).len(), PRESETS);
        assert!(slots_of(None).iter().all(Option::is_none));
        assert_eq!(slots_of(Some(json!({ "a": 1 }))).len(), PRESETS);
        assert_eq!(slots_of(Some(json!([]))).len(), PRESETS);
        let long = slots_of(Some(json!([null, serde_json::to_value(preset(7)).unwrap(), null, serde_json::to_value(preset(8)).unwrap(), null])));
        assert_eq!(long.len(), PRESETS);
        assert_eq!(long.iter().map(Option::is_some).collect::<Vec<_>>(), vec![false, true, false]);
        assert_eq!(slots_of(Some(json!(["junk", 4, null]))).iter().filter(|s| s.is_some()).count(), 0);
    }

    #[test]
    fn a_preset_is_set_overwritten_and_cleared_in_its_own_slot() {
        let set = with_slot(slots_of(None), 1, Some(preset(7)));
        assert_eq!(set.len(), PRESETS);
        assert_eq!(set[1].as_ref().unwrap().blocks[0].file, 7);
        assert!(set[0].is_none() && set[2].is_none());
        let both = with_slot(set, 2, Some(preset(8)));
        let over = with_slot(both, 1, Some(preset(9)));
        assert_eq!(over.iter().map(|s| s.as_ref().map(|d| d.blocks[0].file)).collect::<Vec<_>>(), vec![None, Some(9), Some(8)]);
        let cleared = with_slot(over, 1, None);
        assert_eq!(cleared.iter().map(|s| s.as_ref().map(|d| d.blocks[0].file)).collect::<Vec<_>>(), vec![None, None, Some(8)]);
        assert_eq!(with_slot(Vec::new(), 0, None).len(), PRESETS);
        assert_eq!(with_slot(cleared.clone(), PRESETS, Some(preset(7))).len(), PRESETS);
        let round = slots_of(Some(serde_json::to_value(&cleared).unwrap()));
        assert_eq!(round.iter().map(Option::is_some).collect::<Vec<_>>(), vec![false, false, true]);
    }

    #[test]
    fn a_preset_is_checked_like_the_draft() {
        let have = files();
        let many: Vec<Value> = (0..=BLOCKS_MAX).map(|i| json!({ "kind": "socials", "col": 1, "row": i + 1, "w": 1, "h": 1 })).collect();
        let bodies = [
            json!({ "cols": 16, "blocks": [] }),
            json!({ "cols": 16, "blocks": [{ "id": "a", "kind": "image", "file": 7, "col": 1, "row": 1, "w": 2, "h": 2 }] }),
            json!({ "cols": 7, "blocks": [] }),
            json!({ "cols": 16, "pcols": 9, "blocks": [] }),
            json!({ "cols": 16, "blocks": many }),
            json!({ "cols": 16, "blocks": [{ "kind": "text", "col": 15, "row": 1, "w": 4, "h": 1 }] }),
            json!({ "cols": 16, "blocks": [{ "kind": "text", "col": 1, "row": 1, "w": 2, "h": 1 }, { "kind": "text", "col": 2, "row": 1, "w": 2, "h": 1 }] }),
            json!({ "cols": 16, "blocks": [{ "kind": "image", "file": 404, "col": 1, "row": 1, "w": 2, "h": 2 }] }),
            json!({ "cols": 16, "blocks": [{ "id": "b", "kind": "text", "accent": "red", "col": 1, "row": 1, "w": 2, "h": 1 }] }),
        ];
        for raw in bodies {
            let draft = draft_doc(serde_json::from_value(raw.clone()).unwrap(), &have);
            let kept = preset_doc(serde_json::from_value(raw.clone()).unwrap(), &have);
            assert_eq!(draft.is_ok(), kept.is_ok(), "{raw}");
            match (draft, kept) {
                (Ok(d), Ok(p)) => assert_eq!(d.blocks, p.blocks),
                (Err(d), Err(p)) => assert_eq!(d.message(), p.message()),
                _ => unreachable!(),
            }
        }
    }

    #[test]
    fn a_preset_keeps_its_files_and_reads_back_clean() {
        let have = files();
        let slots = with_slot(with_slot(slots_of(None), 0, Some(preset(7))), 2, Some(preset(9)));
        assert_eq!(slot_files(&slots), HashSet::from([7, 9]));
        let out = slots_answer(&slots, &have);
        let shown = out["slots"].as_array().unwrap();
        assert_eq!(shown.len(), PRESETS);
        assert!(shown[1].is_null());
        assert_eq!(shown[0]["cols"], 16);
        assert_eq!(shown[0]["blocks"][0]["file"], 7);
    }

    #[tokio::test]
    #[ignore]
    async fn a_dropped_save_lets_the_next_save_through() {
        use crate::auth::tests::test_db;
        use std::time::Duration;

        let first = test_db().await;
        let second = test_db().await;
        let name = format!("ablock{}", std::process::id());
        let dropped = tokio::time::timeout(
            Duration::from_millis(300),
            locked(&first, &name, |_conn| {
                Box::pin(async {
                    tokio::time::sleep(Duration::from_secs(60)).await;
                    Ok(())
                })
            }),
        )
        .await;
        assert!(dropped.is_err());
        let next = tokio::time::timeout(Duration::from_secs(5), locked(&second, &name, |_conn| Box::pin(async { Ok(7) }))).await;
        assert!(matches!(next, Ok(Ok(7))), "the next save waited on a lock nobody holds");
    }

    #[tokio::test]
    #[ignore]
    async fn the_sweep_drops_only_old_unused_rows_and_only_once_saved() {
        use crate::auth::tests::{row, test_db};

        let pool = test_db().await;
        let name = format!("absweep{}", std::process::id());
        row(&pool, &name, Some("h")).await;
        let mut pic = block("image");
        pic.file = 1;
        let doc = serde_json::to_value(Doc { cols: 16, pcols: None, blocks: vec![pic] }).unwrap();
        sqlx::query("UPDATE users SET about_draft = $2 WHERE name = $1").bind(&name).bind(doc).execute(&pool).await.unwrap();
        sqlx::query(
            "INSERT INTO about_files (name, id, kind, mime, bytes, created_at, last_used_at) VALUES
             ($1, 1, 'image', 'image/webp', 1, now() - interval '9 days', now() - interval '9 days'),
             ($1, 2, 'image', 'image/webp', 1, now() - interval '9 days', now() - interval '25 hours'),
             ($1, 3, 'image', 'image/webp', 1, now() - interval '9 days', now() - interval '23 hours'),
             ($1, 4, 'image', 'image/webp', 1, now() - interval '9 days', now() - interval '9 days')",
        )
        .bind(&name)
        .execute(&pool)
        .await
        .unwrap();
        let ids = |pool: PgPool, name: String| async move {
            let ids: Vec<i64> = sqlx::query_scalar("SELECT id FROM about_files WHERE name = $1 ORDER BY id").bind(&name).fetch_all(&pool).await.unwrap();
            ids
        };

        let who = name.clone();
        let undone: Result<(), ApiError> = locked(&pool, &name, move |conn| {
            Box::pin(async move {
                let stale = sweep(conn, &who, &HashSet::from([1, 4])).await?;
                assert_eq!(stale, vec![(2, "image/webp".to_owned())]);
                Err(bad("stop"))
            })
        })
        .await;
        assert!(undone.is_err());
        assert_eq!(ids(pool.clone(), name.clone()).await, vec![1, 2, 3, 4]);

        let who = name.clone();
        let stale = locked(&pool, &name, move |conn| Box::pin(async move { sweep(conn, &who, &HashSet::from([1, 4])).await })).await.unwrap();
        assert_eq!(stale, vec![(2, "image/webp".to_owned())]);
        assert_eq!(ids(pool.clone(), name.clone()).await, vec![1, 3, 4]);

        sqlx::query("DELETE FROM about_files WHERE name = $1").bind(&name).execute(&pool).await.unwrap();
        sqlx::query("DELETE FROM users WHERE name = $1").bind(&name).execute(&pool).await.unwrap();
    }

    #[tokio::test]
    #[ignore]
    async fn undo_after_deleting_an_older_picture_still_saves() {
        use crate::auth::{tests::{row, test_db}, Account, Me};

        let s = crate::test_state(test_db().await, crate::shield::Config::from_vars(|_| None)).await;
        let name = format!("abundo{}", std::process::id());
        let id = row(&s.db, &name, Some("h")).await;
        sqlx::query("INSERT INTO about_files (name, id, kind, mime, bytes, created_at) VALUES ($1, 1, 'image', 'image/webp', 1, now() - interval '3 days')")
            .bind(&name)
            .execute(&s.db)
            .await
            .unwrap();
        let me = || Me(Some(Account { id, name: name.clone() }));
        let save = |file: Option<i64>| {
            let blocks: Vec<Value> = file.into_iter().map(|file| json!({ "id": "a", "kind": "image", "file": file, "col": 1, "row": 1, "w": 4, "h": 3 })).collect();
            let body: DraftBody = serde_json::from_value(json!({ "cols": 16, "blocks": blocks })).unwrap();
            put_draft(State(s.clone()), Name(name.clone()), me(), Ok(Json(body)))
        };
        let shown = |page: Value| page["blocks"][0]["file"].as_i64();

        assert_eq!(shown(said(save(Some(1)).await.expect("the page with the picture")).await.1), Some(1));
        assert_eq!(shown(said(save(None).await.expect("the picture deleted")).await.1), None);
        assert_eq!(shown(said(save(Some(1)).await.expect("the undo")).await.1), Some(1));

        save(None).await.expect("deleted again");
        publish(State(s.clone()), Name(name.clone()), me(), Ok(None)).await.expect("published without it");
        assert_eq!(shown(said(save(Some(1)).await.expect("the undo after a publish")).await.1), Some(1));

        sqlx::query("DELETE FROM about_files WHERE name = $1").bind(&name).execute(&s.db).await.unwrap();
        sqlx::query("DELETE FROM users WHERE id = $1").bind(id).execute(&s.db).await.unwrap();
    }

    async fn said(res: Response) -> (StatusCode, Value) {
        let status = res.status();
        let bytes = axum::body::to_bytes(res.into_body(), usize::MAX).await.unwrap();
        (status, serde_json::from_slice(&bytes).unwrap())
    }

    #[tokio::test]
    #[ignore]
    async fn publish_puts_the_sent_page_live_not_the_stored_draft() {
        use crate::auth::{tests::{row, test_db}, Account, Me};

        let s = crate::test_state(test_db().await, crate::shield::Config::from_vars(|_| None)).await;
        let name = format!("absent{}", std::process::id());
        let id = row(&s.db, &name, Some("h")).await;
        let me = || Me(Some(Account { id, name: name.clone() }));
        let body = |md: &str, w: i64| -> DraftBody {
            serde_json::from_value(json!({ "cols": 16, "blocks": [{ "id": "a", "kind": "text", "md": md, "col": 1, "row": 1, "w": w, "h": 3 }] })).unwrap()
        };
        let save = |md: &'static str| put_draft(State(s.clone()), Name(name.clone()), me(), Ok(Json(body(md, 4))));
        let send = |sent: Option<DraftBody>| publish(State(s.clone()), Name(name.clone()), me(), Ok(sent.map(Json)));
        let live = || async { get_published(State(s.clone()), Name(name.clone())).await.expect("the page").0["blocks"][0]["md"].clone() };

        save("half secret").await.expect("a draft from elsewhere");
        let (_, out) = said(send(Some(body("ready", 4))).await.expect("published")).await;
        assert_eq!((out["blocks"][0]["md"].clone(), out["changed"].clone()), (json!("ready"), json!(false)));
        assert_eq!(live().await, json!("ready"));

        save("half secret").await.expect("another draft");
        assert!(send(Some(body("off the grid", 99))).await.is_err());
        assert_eq!(live().await, json!("ready"));

        send(None).await.expect("an older page sends nothing");
        assert_eq!(live().await, json!("half secret"));

        sqlx::query("DELETE FROM users WHERE id = $1").bind(id).execute(&s.db).await.unwrap();
    }

    #[test]
    fn a_stamp_is_plain_and_only_a_known_base_goes_over() {
        let turn = |stamp: Option<&str>, over: Option<Vec<&str>>| Turn { stamp: stamp.map(str::to_owned), over: over.map(|o| o.into_iter().map(str::to_owned).collect()) };
        for bad in ["short", "~abcdefgh", "has space", "quote'quote", "abcdefgh\u{0}"] {
            assert!(checked(turn(Some(bad), None)).is_err(), "{bad}");
        }
        assert!(checked(turn(Some(&"a".repeat(65)), None)).is_err());
        assert!(checked(turn(Some("abcdefgh"), Some(vec!["~abcdefgh", "ijklmnop"]))).is_ok());
        assert!(checked(turn(None, Some(vec!["abcdefgh"; OVER_MAX + 1]))).is_err());
        let now = Version { stamp: "current1".into(), age_ms: 5, now_ms: 9 };
        assert_eq!(turn_at(&turn(None, None), Some(&now)), Place::Next);
        assert_eq!(turn_at(&turn(Some("newstamp"), None), Some(&now)), Place::Next);
        assert_eq!(turn_at(&turn(Some("newstamp"), Some(vec!["earlier1", "current1"])), Some(&now)), Place::Next);
        assert_eq!(turn_at(&turn(Some("newstamp"), Some(vec!["earlier1"])), Some(&now)), Place::Moved);
        assert_eq!(turn_at(&turn(Some("newstamp"), Some(vec![])), Some(&now)), Place::Moved);
        assert_eq!(turn_at(&turn(Some("current1"), Some(vec!["earlier1"])), Some(&now)), Place::Stored);
    }

    #[tokio::test]
    #[ignore]
    async fn two_accounts_with_the_same_page_never_share_a_version() {
        use crate::auth::{tests::{row, test_db}, Account, Me};

        let s = crate::test_state(test_db().await, crate::shield::Config::from_vars(|_| None)).await;
        let names = ["a", "b"].map(|n| format!("abtwin{n}{}", std::process::id()));
        let ids = [row(&s.db, &names[0], Some("h")).await, row(&s.db, &names[1], Some("h")).await];
        let me = |i: usize| Me(Some(Account { id: ids[i], name: names[i].clone() }));
        let read = |i: usize| {
            let sent = get_draft(State(s.clone()), Name(names[i].clone()), me(i));
            async { sent.await.unwrap().0 }
        };
        let put = |i: usize, stamp: &str, over: Value| {
            let body = json!({ "cols": 16, "blocks": [{ "id": "a", "kind": "text", "md": "same", "col": 1, "row": 1, "w": 4, "h": 3 }], "stamp": stamp, "over": [over] });
            let sent = put_draft(State(s.clone()), Name(names[i].clone()), me(i), Ok(Json(serde_json::from_value(body).unwrap())));
            async { said(sent.await.unwrap()).await }
        };

        let (a, b) = (read(0).await, read(1).await);
        assert_eq!(a["blocks"], b["blocks"]);
        assert_ne!(a["version"], b["version"]);
        assert_eq!([&a["owner"], &b["owner"]], [&json!(ids[0]), &json!(ids[1])]);
        assert_eq!(put(1, "stamp-0b", a["version"].clone()).await.0, StatusCode::CONFLICT);
        assert_eq!(put(0, "stamp-0a", a["version"].clone()).await.0, StatusCode::OK);
        assert_eq!(put(1, "stamp-0b", b["version"].clone()).await.0, StatusCode::OK);
        let (a, b) = (read(0).await, read(1).await);
        assert_eq!((a["version"].as_str(), b["version"].as_str()), (Some("stamp-0a"), Some("stamp-0b")));
        sqlx::query("UPDATE users SET about_stamp = NULL, about_stamp_of = NULL WHERE id = ANY($1)").bind(&ids[..]).execute(&s.db).await.unwrap();
        let (a, b) = (read(0).await, read(1).await);
        assert_eq!(a["blocks"], b["blocks"]);
        assert_ne!(a["version"], b["version"]);

        sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(&ids[..]).execute(&s.db).await.unwrap();
    }

    #[tokio::test]
    #[ignore]
    async fn a_late_save_never_lands_over_a_newer_one() {
        use crate::auth::{tests::{row, test_db}, Account, Me};

        let s = crate::test_state(test_db().await, crate::shield::Config::from_vars(|_| None)).await;
        let name = format!("abstamp{}", std::process::id());
        let id = row(&s.db, &name, Some("h")).await;
        let me = || Me(Some(Account { id, name: name.clone() }));
        let put = |md: &str, stamp: Option<&str>, over: Option<Vec<String>>| {
            let body = json!({ "cols": 16, "blocks": [{ "id": "a", "kind": "text", "md": md, "col": 1, "row": 1, "w": 4, "h": 3 }], "stamp": stamp, "over": over });
            let sent = put_draft(State(s.clone()), Name(name.clone()), me(), Ok(Json(serde_json::from_value(body).unwrap())));
            async { said(sent.await.unwrap()).await }
        };
        let go = |body: Value| {
            let sent = publish(State(s.clone()), Name(name.clone()), me(), Ok((!body.is_null()).then(|| Json(serde_json::from_value(body).unwrap()))));
            async { said(sent.await.unwrap()).await }
        };
        let page_of = |md: &str, stamp: &str, over: Vec<String>| json!({ "cols": 16, "blocks": [{ "id": "a", "kind": "text", "md": md, "col": 1, "row": 1, "w": 4, "h": 3 }], "stamp": stamp, "over": over });
        let read = || async { get_draft(State(s.clone()), Name(name.clone()), me()).await.unwrap().0 };
        let version = |v: &Value| v["version"].as_str().unwrap().to_owned();
        let md = |v: &Value| v["blocks"][0]["md"].as_str().unwrap_or("").to_owned();

        let start = version(&read().await);
        assert!(start.starts_with('~'));
        assert_eq!(version(&read().await), start);

        let (code, page) = put("two", Some("stamp-02"), Some(vec![start.clone(), "stamp-01".into()])).await;
        assert_eq!((code, version(&page).as_str()), (StatusCode::OK, "stamp-02"));
        let stored = || async { sqlx::query_scalar::<_, DateTime<Utc>>("SELECT about_stamp_at FROM users WHERE id = $1").bind(id).fetch_one(&s.db).await.unwrap() };
        let saved_at = stored().await;
        let (code, late) = put("one", Some("stamp-01"), Some(vec![start.clone()])).await;
        assert_eq!((code, late["code"].as_str(), version(&late).as_str()), (StatusCode::CONFLICT, Some("draft_moved"), "stamp-02"));
        let written = |v: &Value| v["now"].as_i64().unwrap() - v["age"].as_i64().unwrap();
        assert!(late["age"].as_i64().unwrap() < 60_000);
        tokio::time::sleep(std::time::Duration::from_millis(30)).await;
        let later = read().await;
        assert_eq!(md(&later), "two");
        assert!(later["now"].as_i64() > late["now"].as_i64() && later["age"].as_i64() > late["age"].as_i64());
        assert!((written(&later) - written(&late)).abs() < 1_000 && (written(&later) - written(&page)).abs() < 1_000);

        assert_eq!(stored().await, saved_at, "a refused save and a read leave the time of the last one");
        sqlx::query("UPDATE users SET about_stamp_at = about_stamp_at + interval '1 hour' WHERE id = $1").bind(id).execute(&s.db).await.unwrap();
        let ahead = read().await;
        assert!(ahead["age"].as_i64().unwrap() < 0);
        assert!((written(&ahead) - written(&later) - 3_600_000).abs() < 1_000);

        let (code, again) = put("ignored", Some("stamp-02"), Some(vec![start.clone()])).await;
        assert_eq!((code, md(&again).as_str()), (StatusCode::OK, "two"));

        let (code, page) = put("old client", None, None).await;
        assert_eq!(code, StatusCode::OK);
        let plain = version(&page);
        assert!(good_stamp(&plain) && plain != "stamp-02");

        assert_eq!(go(page_of("sent", "publish1", vec!["stamp-02".into()])).await.0, StatusCode::CONFLICT);
        assert!(read().await["changed"].as_bool().unwrap());
        let (code, live) = go(page_of("sent", "publish1", vec![plain.clone()])).await;
        assert_eq!(md(&live), "sent");
        assert_eq!((code, version(&live).as_str(), live["changed"].as_bool()), (StatusCode::OK, "publish1", Some(false)));
        assert_eq!(put("before publish", Some("stamp-03"), Some(vec![plain])).await.0, StatusCode::CONFLICT);

        assert_eq!(put("three", Some("stamp-04"), Some(vec!["publish1".into()])).await.0, StatusCode::OK);
        assert_eq!(put("old client", Some("stamp-05"), Some(vec!["stamp-04".into()])).await.0, StatusCode::OK);
        assert_eq!(put("over the first", Some("stamp-06"), Some(vec!["publish1".into()])).await.0, StatusCode::CONFLICT);

        sqlx::query("UPDATE users SET bio = 'words', updated_at = now() WHERE id = $1").bind(id).execute(&s.db).await.unwrap();
        assert_eq!(version(&read().await), "stamp-05");
        sqlx::query("UPDATE users SET about_draft = jsonb_set(about_draft, '{blocks,0,md}', '\"older build\"'), updated_at = now() WHERE id = $1").bind(id).execute(&s.db).await.unwrap();
        assert!(version(&read().await).starts_with('~'));
        assert_eq!(put("kept", Some("stamp-07"), Some(vec!["stamp-05".into()])).await.0, StatusCode::CONFLICT);
        sqlx::query("UPDATE users SET about_published = about_draft, about_draft = NULL WHERE id = $1").bind(id).execute(&s.db).await.unwrap();
        assert!(version(&read().await).starts_with('~'));
        let (code, live) = go(Value::Null).await;
        assert_eq!((code, md(&live).as_str()), (StatusCode::OK, "older build"));

        sqlx::query("DELETE FROM users WHERE id = $1").bind(id).execute(&s.db).await.unwrap();
    }
}
