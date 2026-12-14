use std::collections::HashMap;

use image::imageops::FilterType;
use image::{DynamicImage, ImageFormat};

use crate::about_blocks::Block;

use super::{attr, baseline, data_uri, decode, ellipsize, face, font, medium, semibold, width_in, HEIGHT, WIDTH};

const INSET: f32 = 24.0;
const GAP: f32 = 8.0;
const TIGHT_GAP: f32 = 4.0;
const TIGHT_FROM: i64 = 32;
const PAD: f32 = 12.0;
const BG: &str = "#0f1115";
const BG2: &str = "#181b22";
const BG3: &str = "#20242e";
const TEXT1: &str = "#f2f3f5";
const TEXT2: &str = "#9aa3b2";
const TEXT3: &str = "#6e7684";
const PRIMARY: &str = "#4f8bff";
const STROKE: &str = "#2a2f3a";
const STROKE2: &str = "#3a404e";
const NEUTRAL: [&str; 3] = ["#0d1530", "#1b2a55", "#2d2140"];
const MIX_BASE: [u8; 3] = [0x0b, 0x0b, 0x10];
const STRIP: f32 = 160.0;
const STRIP_OPACITY: f32 = 0.7;
const STRIP_INSET: f32 = 40.0;
const STRIP_PFP: f32 = 72.0;
const STRIP_RING: f32 = 4.0;
const STRIP_GAP: f32 = 16.0;
const STRIP_NAME: f32 = 44.0;
const BODY: f32 = 14.0;
const LINE: f32 = 1.5;
const WEEK: [&str; 7] = ["mo", "tu", "we", "th", "fr", "sa", "su"];

pub(crate) struct PageArt {
    pub(crate) cols: i64,
    pub(crate) blocks: Vec<Block>,
    pub(crate) files: HashMap<i64, Vec<u8>>,
    pub(crate) icon: Option<Vec<u8>>,
    pub(crate) name: String,
    pub(crate) followers: i64,
    pub(crate) streams: i64,
    pub(crate) joined: String,
    pub(crate) socials: Vec<String>,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct Rect {
    pub(crate) x: f32,
    pub(crate) y: f32,
    pub(crate) w: f32,
    pub(crate) h: f32,
}

fn gap(cols: i64) -> f32 {
    if cols >= TIGHT_FROM {
        TIGHT_GAP
    } else {
        GAP
    }
}

pub(crate) fn rect_of(b: &Block, cols: i64) -> Rect {
    let cols = cols.max(1);
    let g = gap(cols);
    let grid = WIDTH as f32 - INSET * 2.0;
    let cell = (grid - (cols - 1) as f32 * g) / cols as f32;
    let pitch = cell + g;
    let w = b.w.clamp(1, cols);
    let col = b.col.clamp(1, cols - w + 1);
    Rect { x: INSET + (col - 1) as f32 * pitch, y: INSET + (b.row.max(1) - 1) as f32 * pitch, w: w as f32 * pitch - g, h: b.h.max(1) as f32 * pitch - g }
}

pub(crate) fn seen(b: &Block, cols: i64) -> bool {
    rect_of(b, cols).y < HEIGHT as f32
}

fn video(b: &Block) -> bool {
    b.file > 0 && (b.kind == "clip" || (b.kind == "image" && b.video))
}

pub(crate) fn wanted(cols: i64, blocks: &[Block]) -> Vec<i64> {
    let mut out = Vec::new();
    for b in blocks.iter().filter(|b| seen(b, cols)) {
        if matches!(b.kind.as_str(), "image" | "panel") && b.file > 0 && !video(b) {
            out.push(b.file);
        }
        if b.fill == "image" && b.bg > 0 {
            out.push(b.bg);
        }
        if b.kind == "gallery" {
            out.extend(b.items.iter().map(|i| i.file).filter(|f| *f > 0));
        }
    }
    out.sort_unstable();
    out.dedup();
    out
}


fn hex(raw: &str) -> Option<([u8; 3], f32)> {
    let h = raw.trim().strip_prefix('#')?;
    if !h.chars().all(|c| c.is_ascii_hexdigit()) {
        return None;
    }
    let full: String = match h.len() {
        3 | 4 => h.chars().flat_map(|c| [c, c]).collect(),
        6 | 8 => h.to_owned(),
        _ => return None,
    };
    let byte = |i: usize| u8::from_str_radix(&full[i..i + 2], 16).ok();
    let rgb = [byte(0)?, byte(2)?, byte(4)?];
    let alpha = if full.len() == 8 { f32::from(byte(6)?) / 255.0 } else { 1.0 };
    Some((rgb, alpha))
}

fn css(rgb: [u8; 3]) -> String {
    format!("#{:02x}{:02x}{:02x}", rgb[0], rgb[1], rgb[2])
}

fn paint(raw: &str, fallback: &str) -> String {
    match hex(raw) {
        Some((rgb, a)) => format!("fill=\"{}\" fill-opacity=\"{a}\"", css(rgb)),
        None => format!("fill=\"{fallback}\""),
    }
}

fn stroke(raw: &str, fallback: &str) -> String {
    match hex(raw) {
        Some((rgb, a)) => format!("stroke=\"{}\" stroke-opacity=\"{a}\"", css(rgb)),
        None => format!("stroke=\"{fallback}\""),
    }
}

fn mix(rgb: [u8; 3]) -> [u8; 3] {
    let m = |a: u8, b: u8| (f32::from(a) * 0.45 + f32::from(b) * 0.55).round() as u8;
    [m(rgb[0], MIX_BASE[0]), m(rgb[1], MIX_BASE[1]), m(rgb[2], MIX_BASE[2])]
}

fn blend(b: &Block) -> Vec<(f32, String)> {
    let accent = hex(&b.accent).map(|(c, _)| c);
    if b.from.is_empty() && b.to.is_empty() {
        return match accent {
            Some(a) => vec![(0.0, css(mix(a))), (1.0, css(a))],
            None => vec![(0.0, NEUTRAL[0].to_owned()), (0.55, NEUTRAL[1].to_owned()), (1.0, NEUTRAL[2].to_owned())],
        };
    }
    let (a, z) = match accent {
        Some(a) => (css(mix(a)), css(a)),
        None => (NEUTRAL[0].to_owned(), NEUTRAL[2].to_owned()),
    };
    let pick = |raw: &str, d: String| hex(raw).map_or(d, |(c, _)| css(c));
    vec![(0.0, pick(&b.from, a)), (1.0, pick(&b.to, z))]
}

fn picture(bytes: Option<&Vec<u8>>, w: f32, h: f32) -> Option<String> {
    let img = decode(bytes?)?;
    let (pw, ph) = ((w.round() as u32).max(1), (h.round() as u32).max(1));
    data_uri(&img.resize_to_fill(pw, ph, FilterType::Triangle), ImageFormat::Jpeg)
}

fn image_at(uri: &str, r: Rect) -> String {
    format!("<image x=\"{}\" y=\"{}\" width=\"{}\" height=\"{}\" preserveAspectRatio=\"xMidYMid slice\" xlink:href=\"{uri}\"/>", r.x, r.y, r.w, r.h)
}

#[derive(Clone, Copy, PartialEq, Debug)]
enum Weight {
    Body,
    Semi,
    Bold,
}

fn face_of(w: Weight) -> &'static ttf_parser::Face<'static> {
    match w {
        Weight::Body => medium(),
        Weight::Semi => semibold(),
        Weight::Bold => font(),
    }
}

fn weight_of(w: Weight) -> u16 {
    match w {
        Weight::Body => 500,
        Weight::Semi => 600,
        Weight::Bold => 700,
    }
}

pub(crate) fn plain(line: &str) -> String {
    let mut out = String::new();
    let mut rest = line;
    while let Some(open) = rest.find('[') {
        out.push_str(&rest[..open]);
        let after = &rest[open + 1..];
        match after.find("](").and_then(|mid| after[mid + 2..].find(')').map(|close| (mid, mid + 2 + close))) {
            Some((mid, close)) => {
                out.push_str(&after[..mid]);
                rest = &after[close + 1..];
            }
            None => {
                out.push('[');
                rest = after;
            }
        }
    }
    out.push_str(rest);
    out.replace("**", "").replace("__", "").replace("~~", "").replace('`', "")
}

struct Run {
    text: String,
    size: f32,
    weight: Weight,
}

fn runs(md: &str) -> Vec<Run> {
    let mut out = Vec::new();
    for raw in md.lines() {
        let line = raw.trim();
        let hashes = line.chars().take_while(|c| *c == '#').count();
        let (text, size, weight) = if hashes > 0 && line[hashes..].starts_with(' ') {
            let size = match hashes {
                1 => 22.0,
                2 => 18.0,
                _ => BODY,
            };
            (line[hashes..].trim().to_owned(), size, Weight::Bold)
        } else if let Some(item) = line.strip_prefix("- ").or_else(|| line.strip_prefix("* ")) {
            (format!("• {}", item.trim()), BODY, Weight::Body)
        } else if let Some(q) = line.strip_prefix('>') {
            (q.trim().to_owned(), BODY, Weight::Body)
        } else {
            (line.to_owned(), BODY, Weight::Body)
        };
        out.push(Run { text: plain(&text), size, weight });
    }
    while out.last().is_some_and(|r| r.text.is_empty()) {
        out.pop();
    }
    out
}

pub(crate) fn wrap(f: &'static ttf_parser::Face<'static>, text: &str, size: f32, max: f32) -> Vec<String> {
    let mut lines = Vec::new();
    let mut line = String::new();
    for word in text.split_whitespace() {
        let tried = if line.is_empty() { word.to_owned() } else { format!("{line} {word}") };
        if width_in(f, &tried, size) <= max {
            line = tried;
            continue;
        }
        if !line.is_empty() {
            lines.push(std::mem::take(&mut line));
        }
        let mut piece = String::new();
        for c in word.chars() {
            let next = format!("{piece}{c}");
            if width_in(f, &next, size) > max && !piece.is_empty() {
                lines.push(std::mem::replace(&mut piece, c.to_string()));
            } else {
                piece = next;
            }
        }
        line = piece;
    }
    if !line.is_empty() || lines.is_empty() {
        lines.push(line);
    }
    lines
}

struct Pen {
    x: f32,
    w: f32,
    anchor: &'static str,
}

fn pen(r: Rect, align: &str) -> Pen {
    match align {
        "center" => Pen { x: r.x + r.w / 2.0, w: r.w, anchor: "middle" },
        "right" => Pen { x: r.x + r.w, w: r.w, anchor: "end" },
        _ => Pen { x: r.x, w: r.w, anchor: "start" },
    }
}

fn text_line(p: &Pen, y: f32, text: &str, size: f32, weight: Weight, fill: &str) -> String {
    format!(
        "<text x=\"{}\" y=\"{y}\" text-anchor=\"{}\" font-family=\"Geist\" font-weight=\"{}\" font-size=\"{size}\" {fill}>{}</text>",
        p.x,
        p.anchor,
        weight_of(weight),
        attr(text)
    )
}

fn laid(r: Rect, align: &str, runs: &[(String, f32, Weight, String)]) -> (String, f32) {
    let p = pen(r, align);
    let mut svg = String::new();
    let mut y = r.y;
    for (text, size, weight, fill) in runs {
        let f = face_of(*weight);
        let step = size * LINE;
        for line in wrap(f, text, *size, p.w) {
            if y > r.y + r.h {
                return (svg, y - r.y);
            }
            svg.push_str(&text_line(&p, baseline(f, y + step / 2.0, *size), &line, *size, *weight, fill));
            y += step;
        }
    }
    (svg, y - r.y)
}

fn inner(r: Rect, b: &Block) -> Rect {
    if b.fill == "none" {
        return r;
    }
    let pad = b.pad.map_or(PAD, |p| p.clamp(0, 48) as f32);
    Rect { x: r.x + pad, y: r.y + pad, w: (r.w - pad * 2.0).max(0.0), h: (r.h - pad * 2.0).max(0.0) }
}

fn ink(b: &Block, light: bool, fallback: &str) -> String {
    if light {
        return paint(&b.ink, "#ffffff");
    }
    paint(&b.ink, fallback)
}

fn light(b: &Block) -> bool {
    b.fill == "accent" || b.fill == "image"
}

fn shell(b: &Block, r: Rect, id: &str, files: &HashMap<i64, Vec<u8>>) -> String {
    let (x, y, w, h) = (r.x, r.y, r.w, r.h);
    match b.fill.as_str() {
        "card" => format!("<rect x=\"{}\" y=\"{}\" width=\"{}\" height=\"{}\" {} {} stroke-width=\"1\"/>", x + 0.5, y + 0.5, w - 1.0, h - 1.0, paint(&b.paint, BG2), stroke(&b.edge, STROKE)),
        "accent" => {
            let stops: String = blend(b).iter().map(|(at, c)| format!("<stop offset=\"{at}\" stop-color=\"{c}\"/>")).collect();
            format!("<defs><linearGradient id=\"{id}-g\" x1=\"0\" y1=\"0\" x2=\"1\" y2=\"0\">{stops}</linearGradient></defs><rect x=\"{x}\" y=\"{y}\" width=\"{w}\" height=\"{h}\" fill=\"url(#{id}-g)\"/>")
        }
        "image" => match picture(files.get(&b.bg), w, h) {
            Some(uri) => format!("{}<rect x=\"{x}\" y=\"{y}\" width=\"{w}\" height=\"{h}\" fill=\"#000000\" fill-opacity=\"0.55\"/>", image_at(&uri, r)),
            None => format!("<rect x=\"{}\" y=\"{}\" width=\"{}\" height=\"{}\" fill=\"{BG3}\" stroke=\"{STROKE}\" stroke-width=\"1\"/>", x + 0.5, y + 0.5, w - 1.0, h - 1.0),
        },
        _ => String::new(),
    }
}

fn play(cx: f32, cy: f32, size: f32, fill: &str) -> String {
    let s = size / 24.0;
    format!("<polygon transform=\"translate({} {}) scale({s})\" points=\"6,4 20,12 6,20\" fill=\"{fill}\"/>", cx - size / 2.0, cy - size / 2.0)
}

fn button(r: Rect, label: &str, solid: bool, tint: &str) -> String {
    let (fill, edge, text) = match (solid, hex(tint)) {
        (true, Some((c, _))) => (css(c), css(c), css(super::ink_on(c))),
        (true, None) => (PRIMARY.to_owned(), PRIMARY.to_owned(), "#ffffff".to_owned()),
        (false, Some((c, _))) => (BG2.to_owned(), css(c), TEXT1.to_owned()),
        (false, None) => (BG2.to_owned(), STROKE2.to_owned(), TEXT1.to_owned()),
    };
    let size = 12.0;
    let label = ellipsize(semibold(), label, size, (r.w - 16.0).max(0.0));
    format!(
        "<rect x=\"{}\" y=\"{}\" width=\"{}\" height=\"{}\" fill=\"{fill}\" stroke=\"{edge}\" stroke-width=\"1\"/><text x=\"{}\" y=\"{}\" text-anchor=\"middle\" font-family=\"Geist\" font-weight=\"600\" font-size=\"{size}\" fill=\"{text}\">{}</text>",
        r.x + 0.5,
        r.y + 0.5,
        r.w - 1.0,
        r.h - 1.0,
        r.x + r.w / 2.0,
        baseline(semibold(), r.y + r.h / 2.0, size),
        attr(&label)
    )
}

fn title_runs(b: &Block, light: bool) -> Vec<(String, f32, Weight, String)> {
    if b.title.trim().is_empty() {
        return Vec::new();
    }
    let text = if b.font == "display" { b.title.to_uppercase() } else { b.title.clone() };
    vec![(text, BODY, Weight::Bold, ink(b, light, TEXT1))]
}

fn body_runs(b: &Block, md: &str, light: bool, color: &str) -> Vec<(String, f32, Weight, String)> {
    runs(md).into_iter().map(|r| (r.text, r.size, r.weight, if r.weight == Weight::Bold { ink(b, light, TEXT1) } else { ink(b, light, color) })).collect()
}

fn valigned(b: &Block, area: Rect, content: f32) -> Rect {
    let free = (area.h - content).max(0.0);
    let dy = match b.valign.as_str() {
        "middle" => free / 2.0,
        "bottom" => free,
        _ => 0.0,
    };
    Rect { y: area.y + dy, ..area }
}

fn text_block(b: &Block, area: Rect, runs: &[(String, f32, Weight, String)]) -> String {
    let (_, used) = laid(Rect { h: f32::MAX / 4.0, ..area }, &b.align, runs);
    laid(valigned(b, area, used), &b.align, runs).0
}

fn draw(b: &Block, r: Rect, id: &str, art: &PageArt) -> String {
    let lit = light(b);
    let mut svg = shell(b, r, id, &art.files);
    let a = inner(r, b);
    match b.kind.as_str() {
        "image" => {
            if video(b) {
                svg.push_str(&format!("<rect x=\"{}\" y=\"{}\" width=\"{}\" height=\"{}\" fill=\"#000000\"/>", a.x, a.y, a.w, a.h));
                svg.push_str(&play(a.x + a.w / 2.0, a.y + a.h / 2.0, 40.0, "#ffffff"));
            } else if let Some(uri) = picture(art.files.get(&b.file), a.w, a.h) {
                svg.push_str(&format!("<rect x=\"{}\" y=\"{}\" width=\"{}\" height=\"{}\" fill=\"#000000\"/>", a.x, a.y, a.w, a.h));
                svg.push_str(&image_at(&uri, a));
                svg.push_str(&format!("<rect x=\"{}\" y=\"{}\" width=\"{}\" height=\"{}\" fill=\"none\" stroke=\"{STROKE}\" stroke-width=\"1\"/>", a.x + 0.5, a.y + 0.5, a.w - 1.0, a.h - 1.0));
            }
        }
        "clip" => {
            svg.push_str(&format!("<rect x=\"{}\" y=\"{}\" width=\"{}\" height=\"{}\" fill=\"#000000\"/>", a.x, a.y, a.w, a.h));
            svg.push_str(&play(a.x + a.w / 2.0, a.y + a.h / 2.0, 40.0, "#ffffff"));
        }
        "text" => svg.push_str(&text_block(b, a, &body_runs(b, &b.md, lit, TEXT1))),
        "quote" => {
            let bar = Rect { x: a.x + 14.0, w: (a.w - 14.0).max(0.0), ..a };
            let mut rs: Vec<_> = runs(&b.md).into_iter().map(|r| (r.text, 16.0, r.weight, ink(b, lit, TEXT1))).collect();
            if !b.sub.trim().is_empty() {
                rs.push((format!("— {}", b.sub.trim()), 12.0, Weight::Body, ink(b, lit, TEXT3)));
            }
            let (text, used) = laid(bar, &b.align, &rs);
            svg.push_str(&format!("<rect x=\"{}\" y=\"{}\" width=\"2\" height=\"{}\" fill=\"{PRIMARY}\"/>", a.x, a.y, used.min(a.h)));
            svg.push_str(&text);
        }
        "heading" => {
            let side: f32 = 56.0;
            let banner = lit;
            let area = if banner { Rect { x: r.x + 12.0, y: r.y + 20.0, w: (r.w - 24.0).max(0.0), h: (r.h - 40.0).max(0.0) } } else { a };
            let cy = area.y + (side.max(80.0)) / 2.0;
            let face_x = match b.align.as_str() {
                "center" => area.x + area.w / 2.0 - side / 2.0 - 120.0,
                "right" => area.x + area.w - side,
                _ => area.x,
            };
            svg.push_str(&avatar_square(art, face_x.max(area.x), cy - side / 2.0, side));
            let tx = face_x.max(area.x) + side + 16.0;
            let title_room = (area.x + area.w - tx).max(0.0);
            let big = 24.0;
            let title = ellipsize(font(), b.title.trim(), big, title_room);
            let sub = ellipsize(medium(), b.sub.trim(), BODY, title_room);
            let has_sub = !sub.is_empty();
            let ty = if has_sub { cy - 4.0 } else { cy + big * 0.36 };
            svg.push_str(&format!("<text x=\"{tx}\" y=\"{ty}\" font-family=\"Geist\" font-weight=\"700\" font-size=\"{big}\" {}>{}</text>", ink(b, lit, TEXT1), attr(&title)));
            if has_sub {
                svg.push_str(&format!("<text x=\"{tx}\" y=\"{}\" font-family=\"Geist\" font-weight=\"500\" font-size=\"{BODY}\" {}>{}</text>", cy + 18.0, ink(b, lit, TEXT2), attr(&sub)));
            }
        }
        "panel" => {
            let mut top = a.y;
            if b.file > 0 {
                let head = Rect { x: r.x, y: r.y, w: r.w, h: 112.0_f32.min(r.h) };
                if let Some(uri) = picture(art.files.get(&b.file), head.w, head.h) {
                    svg.push_str(&image_at(&uri, head));
                }
                if !b.title.trim().is_empty() {
                    let p = pen(Rect { x: r.x + 12.0, w: (r.w - 24.0).max(0.0), ..head }, &b.align);
                    let t = ellipsize(font(), &b.title.trim().to_uppercase(), 18.0, p.w);
                    svg.push_str(&text_line(&p, head.y + head.h - 12.0, &t, 18.0, Weight::Bold, "fill=\"#ffffff\""));
                }
                top = head.y + head.h + 12.0;
            }
            let mut rs = if b.file > 0 { Vec::new() } else { title_runs(b, false) };
            rs.extend(body_runs(b, &b.md, false, TEXT2));
            let body = Rect { y: top, h: (a.y + a.h - top).max(0.0), ..a };
            let (text, used) = laid(body, &b.align, &rs);
            svg.push_str(&text);
            if !b.label.trim().is_empty() {
                let w = (width_in(semibold(), b.label.trim(), 12.0) + 24.0).min(body.w);
                let by = body.y + used + 8.0;
                if by + 28.0 <= r.y + r.h {
                    let bx = match b.align.as_str() {
                        "center" => body.x + (body.w - w) / 2.0,
                        "right" => body.x + body.w - w,
                        _ => body.x,
                    };
                    svg.push_str(&button(Rect { x: bx, y: by, w, h: 28.0 }, b.label.trim(), false, &b.tint));
                }
            }
        }
        "gallery" => {
            let min = 136.0;
            let per = ((a.w + 8.0) / (min + 8.0)).floor().max(1.0);
            let n = (b.items.len() as f32).min(per).max(1.0);
            let tile = (a.w - (n - 1.0) * 8.0) / n;
            for (i, item) in b.items.iter().enumerate() {
                let (col, row) = ((i as f32) % per, ((i as f32) / per).floor());
                let t = Rect { x: a.x + col * (tile + 8.0), y: a.y + row * 92.0, w: tile, h: 84.0 };
                match picture(art.files.get(&item.file), t.w, t.h) {
                    Some(uri) => svg.push_str(&image_at(&uri, t)),
                    None => svg.push_str(&format!("<rect x=\"{}\" y=\"{}\" width=\"{}\" height=\"{}\" fill=\"{}\"/>", t.x, t.y, t.w, t.h, NEUTRAL[1])),
                }
                if !item.label.is_empty() {
                    let l = ellipsize(semibold(), &item.label, 12.0, (t.w - 16.0).max(0.0));
                    svg.push_str(&format!("<text x=\"{}\" y=\"{}\" font-family=\"Geist\" font-weight=\"600\" font-size=\"12\" fill=\"#ffffff\">{}</text>", t.x + 8.0, t.y + t.h - 8.0, attr(&l)));
                }
            }
        }
        "buttons" => {
            let items: Vec<_> = b.items.iter().filter(|i| !i.label.trim().is_empty() || !i.href.is_empty()).collect();
            for (i, item) in items.iter().enumerate() {
                let label = if item.label.trim().is_empty() { item.href.as_str() } else { item.label.trim() };
                svg.push_str(&button(Rect { x: a.x, y: a.y + i as f32 * 40.0, w: a.w, h: 32.0 }, label, i == 0, &b.tint));
            }
        }
        "socials" => {
            let (text, used) = laid(a, &b.align, &title_runs(b, lit));
            svg.push_str(&text);
            let mut x = a.x;
            let y = a.y + used + if used > 0.0 { 8.0 } else { 0.0 };
            for kind in &art.socials {
                let w = width_in(semibold(), kind, 12.0) + 20.0;
                if x + w > a.x + a.w {
                    break;
                }
                svg.push_str(&button(Rect { x, y, w, h: 28.0 }, kind, false, &b.tint));
                x += w + 8.0;
            }
        }
        "schedule" => {
            let (title, used) = laid(a, &b.align, &title_runs(b, lit));
            svg.push_str(&title);
            let ty = a.y + used + if used > 0.0 { 8.0 } else { 0.0 };
            let cell = (a.w - 6.0 * 4.0) / 7.0;
            for (i, day) in WEEK.iter().enumerate() {
                let x = a.x + i as f32 * (cell + 4.0);
                svg.push_str(&format!("<rect x=\"{}\" y=\"{}\" width=\"{}\" height=\"27\" fill=\"{BG3}\" stroke=\"{STROKE}\" stroke-width=\"1\"/>", x + 0.5, ty + 0.5, (cell - 1.0).max(0.0)));
                svg.push_str(&format!("<text x=\"{}\" y=\"{}\" text-anchor=\"middle\" font-family=\"Geist\" font-weight=\"600\" font-size=\"11\" fill=\"{TEXT3}\">{day}</text>", x + cell / 2.0, baseline(semibold(), ty + 14.0, 11.0)));
            }
            let list = Rect { y: ty + 36.0, h: (a.y + a.h - ty - 36.0).max(0.0), ..a };
            let (days, used) = day_lines(b, list, lit);
            svg.push_str(&days);
            let top = list.y + used + if used > 0.0 { 8.0 } else { 0.0 };
            let body = Rect { y: top, h: (a.y + a.h - top).max(0.0), ..a };
            svg.push_str(&laid(body, &b.align, &body_runs(b, &b.md, lit, TEXT2)).0);
        }
        "sound" => {
            let cy = a.y + 20.0_f32.min(a.h / 2.0).max(0.0);
            svg.push_str(&format!("<rect x=\"{}\" y=\"{}\" width=\"40\" height=\"40\" fill=\"{PRIMARY}\"/>", a.x, cy - 20.0));
            svg.push_str(&play(a.x + 20.0, cy, 20.0, "#ffffff"));
            let t = ellipsize(font(), b.title.trim(), BODY, (a.w - 52.0).max(0.0));
            svg.push_str(&format!("<text x=\"{}\" y=\"{}\" font-family=\"Geist\" font-weight=\"700\" font-size=\"{BODY}\" {}>{}</text>", a.x + 52.0, baseline(font(), cy, BODY), ink(b, lit, TEXT1), attr(&t)));
        }
        "stats" => svg.push_str(&stats(b, a, art, lit)),
        "divider" => {
            let y = r.y + 12.0;
            let line = hex(&b.edge).map_or_else(|| STROKE.to_owned(), |(c, _)| css(c));
            let word = b.title.trim().to_uppercase();
            if word.is_empty() {
                svg.push_str(&format!("<rect x=\"{}\" y=\"{y}\" width=\"{}\" height=\"1\" fill=\"{line}\"/>", r.x, r.w));
            } else {
                let ww = width_in(semibold(), &word, 11.0);
                let mid = r.x + r.w / 2.0;
                svg.push_str(&format!("<rect x=\"{}\" y=\"{y}\" width=\"{}\" height=\"1\" fill=\"{line}\"/>", r.x, (r.w - ww) / 2.0 - 12.0));
                svg.push_str(&format!("<rect x=\"{}\" y=\"{y}\" width=\"{}\" height=\"1\" fill=\"{line}\"/>", mid + ww / 2.0 + 12.0, (r.w - ww) / 2.0 - 12.0));
                svg.push_str(&format!("<text x=\"{mid}\" y=\"{}\" text-anchor=\"middle\" font-family=\"Geist\" font-weight=\"600\" font-size=\"11\" {}>{}</text>", baseline(semibold(), y, 11.0), ink(b, false, TEXT3), attr(&word)));
            }
        }
        _ => {}
    }
    svg
}

pub(crate) fn described(b: &Block) -> Vec<(&'static str, String)> {
    WEEK.iter()
        .zip(&b.days)
        .filter_map(|(day, text)| {
            let text = text.split_whitespace().collect::<Vec<_>>().join(" ");
            (!text.is_empty()).then_some((*day, text))
        })
        .collect()
}

fn day_lines(b: &Block, r: Rect, lit: bool) -> (String, f32) {
    let step = BODY * LINE;
    let gap = 6.0;
    let mut svg = String::new();
    let mut y = r.y;
    for (day, text) in described(b) {
        if y + step > r.y + r.h {
            break;
        }
        let day_w = width_in(semibold(), day, BODY);
        let room = (r.w - day_w - gap).max(0.0);
        let text = ellipsize(medium(), &text, BODY, room);
        let full = day_w + gap + width_in(medium(), &text, BODY);
        let x = match b.align.as_str() {
            "center" => r.x + (r.w - full).max(0.0) / 2.0,
            "right" => r.x + (r.w - full).max(0.0),
            _ => r.x,
        };
        let left = Pen { x, w: day_w, anchor: "start" };
        let right = Pen { x: x + day_w + gap, w: room, anchor: "start" };
        svg.push_str(&text_line(&left, baseline(semibold(), y + step / 2.0, BODY), day, BODY, Weight::Semi, &ink(b, lit, TEXT1)));
        svg.push_str(&text_line(&right, baseline(medium(), y + step / 2.0, BODY), &text, BODY, Weight::Body, &ink(b, lit, TEXT2)));
        y += step;
    }
    (svg, y - r.y)
}

fn compact(n: i64) -> String {
    match n {
        n if n < 1000 => n.to_string(),
        n if n < 10_000 => format!("{}K", (n / 100) as f64 / 10.0),
        n if n < 1_000_000 => format!("{}K", n / 1000),
        n => format!("{}M", (n / 100_000) as f64 / 10.0),
    }
}

fn stats(b: &Block, a: Rect, art: &PageArt, lit: bool) -> String {
    let mut figures = vec![(compact(art.followers), "followers"), (compact(art.streams), "streams")];
    if !art.joined.is_empty() {
        figures.push((art.joined.clone(), "joined"));
    }
    let n = figures.len() as f32;
    let f = (a.h / (n * (1.334 + 5.0 / 12.0 * 1.6 + 1.0 / 3.0))).min(a.w / 4.5).clamp(12.0, 56.0);
    let item = f * 1.334 + f * 5.0 / 12.0 * 1.6;
    let total = n * item + (n - 1.0) * f / 3.0;
    let mut y = a.y + ((a.h - total) / 2.0).max(0.0);
    let p = pen(a, &b.align);
    let mut svg = String::new();
    for (value, word) in figures {
        svg.push_str(&text_line(&p, baseline(font(), y + f * 1.334 / 2.0, f), &value, f, Weight::Bold, &ink(b, lit, TEXT1)));
        let small = f * 5.0 / 12.0;
        svg.push_str(&text_line(&p, baseline(semibold(), y + f * 1.334 + small * 0.8, small), &word.to_uppercase(), small, Weight::Semi, &ink(b, lit, TEXT3)));
        y += item + f / 3.0;
    }
    svg
}

fn icon_uri(art: &PageArt, side: f32) -> (Option<String>, bool) {
    match art.icon.as_deref().and_then(decode) {
        Some(img) => (data_uri(&img.resize_to_fill(side as u32, side as u32, FilterType::Lanczos3), ImageFormat::Png), false),
        None => (data_uri(&DynamicImage::ImageRgba8(face(&art.name)), ImageFormat::Png), true),
    }
}

fn avatar_square(art: &PageArt, x: f32, y: f32, side: f32) -> String {
    let (uri, pixelated) = icon_uri(art, side);
    let rendering = if pixelated { " image-rendering=\"optimizeSpeed\"" } else { "" };
    uri.map(|u| format!("<image x=\"{x}\" y=\"{y}\" width=\"{side}\" height=\"{side}\" preserveAspectRatio=\"xMidYMid slice\"{rendering} xlink:href=\"{u}\"/>")).unwrap_or_default()
}

pub(crate) fn page_svg(art: &PageArt) -> String {
    let w = WIDTH as f32;
    let h = HEIGHT as f32;
    let mut body = String::new();
    for (i, b) in art.blocks.iter().filter(|b| seen(b, art.cols)).enumerate() {
        let r = rect_of(b, art.cols);
        let id = format!("b{i}");
        body.push_str(&format!(
            "<defs><clipPath id=\"{id}-c\"><rect x=\"{}\" y=\"{}\" width=\"{}\" height=\"{}\"/></clipPath></defs><g clip-path=\"url(#{id}-c)\">{}</g>",
            r.x,
            r.y,
            r.w,
            r.h,
            draw(b, r, &id, art)
        ));
    }
    let strip_top = h - STRIP;
    let outer = STRIP_PFP / 2.0;
    let inner_r = outer - STRIP_RING;
    let (cx, cy) = (STRIP_INSET + outer, h - STRIP_INSET - outer);
    let (uri, pixelated) = icon_uri(art, inner_r * 2.0);
    let rendering = if pixelated { " image-rendering=\"optimizeSpeed\"" } else { "" };
    let pfp = uri
        .map(|u| format!("<image x=\"{}\" y=\"{}\" width=\"{d}\" height=\"{d}\" preserveAspectRatio=\"xMidYMid slice\" clip-path=\"url(#pfp)\"{rendering} xlink:href=\"{u}\"/>", cx - inner_r, cy - inner_r, d = inner_r * 2.0))
        .unwrap_or_default();
    let tx = STRIP_INSET + STRIP_PFP + STRIP_GAP;
    let name = ellipsize(font(), &art.name, STRIP_NAME, w - tx - STRIP_INSET);
    format!(
        "<svg xmlns=\"http://www.w3.org/2000/svg\" xmlns:xlink=\"http://www.w3.org/1999/xlink\" width=\"{w}\" height=\"{h}\" viewBox=\"0 0 {w} {h}\">\
         <defs>\
         <radialGradient id=\"glow\" cx=\"{gx}\" cy=\"0\" r=\"{gr}\" gradientUnits=\"userSpaceOnUse\" gradientTransform=\"translate({gx} 0) scale(1 {gs}) translate(-{gx} 0)\"><stop offset=\"0\" stop-color=\"{PRIMARY}\" stop-opacity=\"0.16\"/><stop offset=\"0.7\" stop-color=\"{PRIMARY}\" stop-opacity=\"0\"/></radialGradient>\
         <linearGradient id=\"strip\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"1\"><stop offset=\"0\" stop-color=\"#000000\" stop-opacity=\"0\"/><stop offset=\"1\" stop-color=\"#000000\" stop-opacity=\"{STRIP_OPACITY}\"/></linearGradient>\
         <clipPath id=\"pfp\"><circle cx=\"{cx}\" cy=\"{cy}\" r=\"{inner_r}\"/></clipPath>\
         </defs>\
         <rect width=\"{w}\" height=\"{h}\" fill=\"{BG}\"/>\
         <rect width=\"{w}\" height=\"{h}\" fill=\"url(#glow)\"/>\
         {body}\
         <rect y=\"{strip_top}\" width=\"{w}\" height=\"{STRIP}\" fill=\"url(#strip)\"/>\
         <circle cx=\"{cx}\" cy=\"{cy}\" r=\"{outer}\" fill=\"{BG}\"/>\
         {pfp}\
         <text x=\"{tx}\" y=\"{ny}\" font-family=\"Geist\" font-weight=\"700\" font-size=\"{STRIP_NAME}\" fill=\"#ffffff\">{name}</text>\
         </svg>",
        gx = w / 2.0,
        gr = w * 0.6,
        gs = 0.55 * 2.0 * h / (w * 1.2),
        ny = baseline(font(), cy, STRIP_NAME),
        name = attr(&name),
    )
}
