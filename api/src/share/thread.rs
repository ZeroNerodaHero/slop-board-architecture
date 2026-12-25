use std::sync::OnceLock;

use axum::extract::{Path, RawQuery, State};
use axum::http::HeaderMap;
use axum::response::Response;
use chrono::{DateTime, Utc};
use image::imageops::FilterType;
use image::{DynamicImage, ImageFormat, RgbImage, RgbaImage};
use sqlx::PgPool;
use uuid::Uuid;

use super::{
    attr, bury, cache_for, clip, counted, css, data_uri, decode, draw, ellipsize, face_hash, fingerprint, flat, font, hatch, hsl, kept_card, medium, pixels, site_image, stand_in, stripe_rgb, tint_rgb,
    width_in, Format, Head, Spot, SITE, SITE_ICON, SITE_INK, SITE_STAND,
};
use crate::AppState;

const THREAD_RENDER: &str = "1";
const TITLE_MAX: usize = 70;
const DESCRIPTION_MAX: usize = 180;
const TEXT_READ: i32 = 600;
const REPLY_FACES: i64 = 3;
const HATCH_STEP: f32 = 19.8;
const GHOST_X: f32 = 770.0;
const GHOST_Y: f32 = -120.0;
const GHOST_SIDE: f32 = 360.0;
const GHOST_OPACITY: f32 = 0.42;
const TAB_Y: f32 = 40.0;
const TAB_H: f32 = 76.0;
const TAB_SIZE: f32 = 34.0;
const NUMBER_SIZE: f32 = 26.0;
const FRAME_X: f32 = 60.0;
const FRAME_Y: f32 = 104.0;
const FRAME_W: f32 = 1080.0;
const FRAME_H: f32 = 482.0;
const FRAME_INK: f32 = 12.0;
const INSET: f32 = 28.0;
const THUMB_TOP: f32 = 24.0;
const THUMB: f32 = 300.0;
const THUMB_RIM: f32 = 4.0;
const COLUMN_GAP: f32 = 30.0;
const FILE_SIZE: f32 = 20.0;
const SUBJECT_SIZE: f32 = 44.0;
const SUBJECT_MIN: f32 = 38.0;
const SUBJECT_TRACK: f32 = -1.0;
const SUBJECT_LINE: f32 = 48.0;
const SUBJECT_LINES: usize = 2;
const NAME_SIZE: f32 = 26.0;
const DATE_SIZE: f32 = 22.0;
const BODY_SIZE: f32 = 26.0;
const BODY_LINE: f32 = 33.0;
const BODY_LINES: usize = 4;
const FOOT: f32 = 56.0;
const STAT_SIZE: f32 = 26.0;
const FACE_BOX: f32 = 48.0;
const FACE_STEP: f32 = 44.0;
const MARK: f32 = 56.0;
const BRAND_SIZE: f32 = 30.0;

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Poster {
    pub(crate) no: i64,
    pub(crate) name: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Lead {
    pub(crate) id: Uuid,
    pub(crate) mime: String,
    pub(crate) width: Option<i32>,
    pub(crate) height: Option<i32>,
    pub(crate) video: Option<(String, i32)>,
}

#[derive(Clone, Debug)]
pub(crate) struct ThreadCard {
    pub(crate) board: String,
    pub(crate) hue: i16,
    pub(crate) board_open: bool,
    pub(crate) hidden: bool,
    pub(crate) slug: String,
    pub(crate) subject: String,
    pub(crate) op: Poster,
    pub(crate) at: DateTime<Utc>,
    pub(crate) text: String,
    pub(crate) replies: i64,
    pub(crate) images: i64,
    pub(crate) lead: Option<Lead>,
    pub(crate) repliers: Vec<Poster>,
}

impl ThreadCard {
    pub(crate) fn shown(&self) -> bool {
        self.board_open && !self.hidden
    }

    fn counts(&self) -> String {
        format!("{} · {}", counted(self.replies, "reply", "replies"), counted(self.images, "image", "images"))
    }

    fn format(&self) -> Format {
        if self.lead.is_some() { Format::Jpeg } else { Format::Png }
    }

    fn file_line(&self) -> String {
        let Some(lead) = &self.lead else {
            return if self.op.name.is_some() { "File: (no file) · OP's bury".to_owned() } else { "File: (no file)".to_owned() };
        };
        let size = match (lead.width, lead.height) {
            (Some(w), Some(h)) => format!("{w}x{h}"),
            _ => String::new(),
        };
        match &lead.video {
            Some((name, bytes)) if size.is_empty() => format!("File: {} ({})", flat(name), megabytes(*bytes)),
            Some((name, bytes)) => format!("File: {} ({}, {size})", flat(name), megabytes(*bytes)),
            None if size.is_empty() => "File: image".to_owned(),
            None => format!("File: image ({size})"),
        }
    }

    fn words(&self) -> String {
        super::about::plain(&flat(&self.text))
    }

    fn stamp(&self) -> String {
        format!("{} No.{}", self.at.format("%m/%d/%y(%a)%H:%M:%S"), self.op.no)
    }

    pub(crate) fn version(&self) -> String {
        let lead = self.lead.as_ref().map_or_else(String::new, |l| format!("{}:{}", l.id, self.file_line()));
        let repliers: Vec<String> = self.repliers.iter().map(|p| format!("{}:{}", p.no, p.name.as_deref().unwrap_or(""))).collect();
        fingerprint(&[
            "thread",
            THREAD_RENDER,
            &self.board,
            &self.hue.to_string(),
            &self.slug,
            &self.subject,
            &self.stamp(),
            self.op.name.as_deref().unwrap_or(""),
            &flat(&self.text),
            &self.counts(),
            &lead,
            &repliers.join(","),
        ])
    }
}

fn megabytes(bytes: i32) -> String {
    let b = f64::from(bytes.max(0));
    if b >= 1024.0 * 1024.0 {
        format!("{:.1} MB", b / (1024.0 * 1024.0))
    } else {
        format!("{} KB", (b / 1024.0).ceil() as i64)
    }
}

pub(crate) fn valid_slug(slug: &str) -> bool {
    (1..=64).contains(&slug.len()) && slug.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

pub(crate) fn valid_board(board: &str) -> bool {
    (1..=32).contains(&board.len()) && board.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
}

pub(crate) fn thread_head(origin: &str, card: Option<&ThreadCard>) -> Head {
    let Some(card) = card.filter(|c| c.shown()) else {
        return super::site_head(origin);
    };
    let board = format!("/{}/", card.board);
    let og_title = format!("{} — {board}", clip(&card.subject, TITLE_MAX - board.chars().count() - 3));
    let text = card.words();
    let lead = if text.is_empty() { card.counts() } else { format!("{} · {text}", card.counts()) };
    Head {
        title: format!("{og_title} · {SITE}"),
        og_title,
        description: clip(&lead, DESCRIPTION_MAX),
        url: format!("{origin}/board/{}/{}", card.board, card.slug),
        image: format!("{origin}/api/og/threads/{}/{}.{}?v={}", card.board, card.slug, card.format().ext(), card.version()),
        sized: true,
        theme: Some(css(stripe_rgb(card.hue))),
        image_only: false,
    }
}

type ThreadRow = (String, i16, bool, bool, Uuid, String, String, i32, i32, Option<i64>, Option<DateTime<Utc>>, Option<String>, Option<String>, Option<Uuid>, Option<Uuid>);

pub(crate) async fn load(db: &PgPool, board: &str, slug: &str) -> Result<Option<ThreadCard>, sqlx::Error> {
    let row: Option<ThreadRow> = sqlx::query_as(
        "SELECT b.slug, b.hue, b.archived_at IS NULL, t.archived_at IS NOT NULL AND t.archive_reason = 'admin', t.id, t.slug, t.subject, t.reply_count, t.image_count,
                op.public_id, op.created_at, left(op.body, $3),
                CASE WHEN op.as_account THEN COALESCE(ou.name, 'deleted') END,
                t.thumb_image_id, op.id
         FROM boards b JOIN board_threads t ON t.board_id = b.id
         LEFT JOIN board_posts op ON op.thread_id = t.id AND op.is_op
         LEFT JOIN users ou ON op.as_account AND ou.id = op.author_id
         WHERE b.slug = $1 AND t.slug = $2",
    )
    .bind(board)
    .bind(slug)
    .bind(TEXT_READ)
    .fetch_optional(db)
    .await?;
    let Some((board, hue, board_open, hidden, thread, slug, subject, replies, images, Some(no), Some(at), Some(text), op_name, thumb, Some(op_id))) = row else {
        return Ok(None);
    };
    let lead = match thumb {
        Some(id) => load_lead(db, id, op_id).await?,
        None => None,
    };
    let rows: Vec<(i64, Option<String>)> = sqlx::query_as(
        "SELECT p.public_id, CASE WHEN p.as_account THEN COALESCE(u.name, 'deleted') END
         FROM board_posts p LEFT JOIN users u ON p.as_account AND u.id = p.author_id
         WHERE p.thread_id = $1 AND NOT p.is_op
         ORDER BY p.public_id DESC LIMIT $2",
    )
    .bind(thread)
    .bind(REPLY_FACES)
    .fetch_all(db)
    .await?;
    let repliers = rows.into_iter().rev().map(|(no, name)| Poster { no, name }).collect();
    Ok(Some(ThreadCard {
        board,
        hue,
        board_open,
        hidden,
        slug,
        subject,
        op: Poster { no, name: op_name },
        at,
        text,
        replies: i64::from(replies),
        images: i64::from(images),
        lead,
        repliers,
    }))
}

async fn load_lead(db: &PgPool, id: Uuid, op: Uuid) -> Result<Option<Lead>, sqlx::Error> {
    let found: Option<(String, Option<i32>, Option<i32>)> = sqlx::query_as(
        "SELECT i.mime, i.width, i.height FROM chat_images i
         WHERE i.id = $1 AND i.posted_kind = 'public' AND NOT i.nsfw AND NOT i.graphic
           AND NOT EXISTS (SELECT 1 FROM media_removed r WHERE r.id = i.id)",
    )
    .bind(id)
    .fetch_optional(db)
    .await?;
    let Some((mime, width, height)) = found else { return Ok(None) };
    let video: Option<(String, i32, Option<i32>, Option<i32>)> =
        sqlx::query_as("SELECT f.name, f.bytes, f.width, f.height FROM board_post_files f WHERE f.post_id = $1 AND f.kind = 'video' AND f.poster = $2 LIMIT 1").bind(op).bind(id).fetch_optional(db).await?;
    Ok(Some(match video {
        Some((name, bytes, w, h)) => Lead { id, mime, width: w.or(width), height: h.or(height), video: Some((name, bytes)) },
        None => Lead { id, mime, width, height, video: None },
    }))
}

async fn lead_bytes(s: &AppState, lead: &Lead) -> Option<Vec<u8>> {
    for side in crate::chat_images::THUMB_SIDES.into_iter().rev() {
        if let Ok(Some(bytes)) = crate::s3::get(&s.s3, &crate::chat_images::thumb_key(lead.id, side)).await {
            return Some(bytes);
        }
    }
    crate::s3::get(&s.s3, &crate::chat_images::key_of(lead.id, &lead.mime)).await.ok().flatten()
}

pub(crate) fn bury_of(p: &Poster) -> RgbaImage {
    let pal = match &p.name {
        Some(name) => {
            let h = face_hash(&name.trim().to_lowercase());
            [(h & 0xf) as usize, ((h >> 4) & 0xf) as usize, ((h >> 8) & 0xf) as usize, ((h >> 12) & 0xf) as usize]
        }
        None => bury::mark_pal(&format!("post:{}", p.no)),
    };
    let side = 256;
    let px = bury::sprite(pal);
    RgbaImage::from_fn(side, side, |x, y| {
        let [r, g, b, _] = px.get((y * side + x) as usize).copied().unwrap_or([0, 0, 0, 0]);
        image::Rgba([r, g, b, 255])
    })
}

fn bury_uri(p: &Poster) -> String {
    data_uri(&DynamicImage::ImageRgba8(bury_of(p)), ImageFormat::Png).unwrap_or_default()
}

fn icon_uri() -> &'static str {
    static URI: OnceLock<String> = OnceLock::new();
    URI.get_or_init(|| {
        use base64::Engine;
        format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(SITE_ICON))
    })
}

fn lines(f: &'static ttf_parser::Face<'static>, text: &str, size: f32, max: f32, most: usize) -> Vec<String> {
    let mut out = super::about::wrap(f, text, size, max);
    if out.len() > most {
        out.truncate(most);
        if let Some(last) = out.last_mut() {
            *last = ellipsize(f, &format!("{last}…"), size, max);
        }
    }
    out.retain(|l| !l.is_empty());
    out
}

fn subject_lines(subject: &str, max: f32) -> (Vec<String>, f32) {
    let tracked = |size: f32| width_in(font(), subject, size) + SUBJECT_TRACK * subject.chars().count().saturating_sub(1) as f32;
    let mut size = SUBJECT_SIZE;
    while size >= SUBJECT_MIN {
        if tracked(size) <= max {
            return (vec![subject.to_owned()], size);
        }
        size -= 2.0;
    }
    (lines(font(), subject, SUBJECT_SIZE, max, SUBJECT_LINES), SUBJECT_SIZE)
}

pub(crate) struct ThreadArt {
    pub(crate) card: ThreadCard,
    pub(crate) lead: Option<Vec<u8>>,
}

pub(crate) fn thread_svg(art: &ThreadArt) -> String {
    let card = &art.card;
    let (w, h) = (super::WIDTH as f32, super::HEIGHT as f32);
    let color = css(stripe_rgb(card.hue));
    let pale = css(tint_rgb(card.hue));
    let dark = css(hsl(f64::from(card.hue), 0.70, 0.28));
    let mid = css(hsl(f64::from(card.hue), 0.35, 0.40));
    let icon = icon_uri();
    let tab = format!("/{}/", card.board);
    let tab_text = width_in(font(), &tab, TAB_SIZE).ceil();
    let (ix, iy) = (FRAME_X + FRAME_INK, FRAME_Y + FRAME_INK);
    let (iw, ih) = (FRAME_W - FRAME_INK * 2.0, FRAME_H - FRAME_INK * 2.0);
    let (tx, ty) = (ix + INSET, iy + THUMB_TOP);
    let cx = tx + THUMB + COLUMN_GAP;
    let column = ix + iw - INSET - cx;
    let thumb = match art.lead.as_deref().and_then(decode) {
        Some(img) => data_uri(&img.resize_to_fill(THUMB as u32, THUMB as u32, FilterType::Triangle), ImageFormat::Jpeg)
            .map(|uri| format!("<image x=\"{tx}\" y=\"{ty}\" width=\"{THUMB}\" height=\"{THUMB}\" preserveAspectRatio=\"xMidYMid slice\" xlink:href=\"{uri}\"/>"))
            .unwrap_or_default(),
        None => format!(
            "<rect x=\"{tx}\" y=\"{ty}\" width=\"{THUMB}\" height=\"{THUMB}\" fill=\"{color}\"/><image x=\"{tx}\" y=\"{ty}\" width=\"{THUMB}\" height=\"{THUMB}\" image-rendering=\"optimizeSpeed\" xlink:href=\"{uri}\"/>",
            uri = bury_uri(&card.op),
        ),
    };
    let file_line = if art.lead.is_some() || card.lead.is_none() { card.file_line() } else { "File: (no file)".to_owned() };
    let mut words = String::new();
    let mut y = ty + 22.0;
    words.push_str(&format!("<text x=\"{cx}\" y=\"{y}\" font-family=\"Geist\" font-weight=\"500\" font-size=\"{FILE_SIZE}\" fill=\"{mid}\">{}</text>", attr(&ellipsize(medium(), &file_line, FILE_SIZE, column))));
    y += 22.0;
    let (subject, subject_size) = subject_lines(&flat(&card.subject), column);
    for line in subject {
        y += SUBJECT_LINE;
        words.push_str(&format!("<text x=\"{cx}\" y=\"{y}\" font-family=\"Geist\" font-weight=\"700\" font-size=\"{subject_size}\" letter-spacing=\"{SUBJECT_TRACK}\" fill=\"{SITE_INK}\">{}</text>", attr(&line)));
    }
    y += 40.0;
    let name = card.op.name.clone().unwrap_or_else(|| "Anonymous".to_owned());
    let name = ellipsize(font(), &name, NAME_SIZE, column / 2.0);
    let name_w = width_in(font(), &name, NAME_SIZE);
    let stamp_x = cx + name_w + 14.0;
    words.push_str(&format!(
        "<text x=\"{cx}\" y=\"{y}\" font-family=\"Geist\" font-weight=\"700\" font-size=\"{NAME_SIZE}\" fill=\"{dark}\">{}</text>\
         <text x=\"{stamp_x}\" y=\"{y}\" font-family=\"Geist\" font-weight=\"500\" font-size=\"{DATE_SIZE}\" fill=\"{mid}\">{}</text>",
        attr(&name),
        attr(&ellipsize(medium(), &card.stamp(), DATE_SIZE, cx + column - stamp_x)),
    ));
    y += 12.0;
    for line in lines(medium(), &card.words(), BODY_SIZE, column, BODY_LINES) {
        y += BODY_LINE;
        words.push_str(&format!("<text x=\"{cx}\" y=\"{y}\" font-family=\"Geist\" font-weight=\"500\" font-size=\"{BODY_SIZE}\" fill=\"{SITE_INK}\">{}</text>", attr(&line)));
    }
    let foot_y = iy + ih - INSET + 4.0 - FOOT;
    let stat = card.counts();
    let stat_x = tx - THUMB_RIM;
    let stat_w = width_in(font(), &stat, STAT_SIZE).ceil() + 40.0;
    let mut faces = String::new();
    for (i, p) in card.repliers.iter().take(REPLY_FACES as usize).enumerate() {
        let bx = stat_x + stat_w + 16.0 + i as f32 * FACE_STEP;
        faces.push_str(&format!(
            "<rect x=\"{bx}\" y=\"{by}\" width=\"{FACE_BOX}\" height=\"{FACE_BOX}\" fill=\"{SITE_INK}\"/><image x=\"{fx}\" y=\"{fy}\" width=\"{fs}\" height=\"{fs}\" image-rendering=\"optimizeSpeed\" xlink:href=\"{uri}\"/>",
            by = foot_y + 4.0,
            fx = bx + 3.0,
            fy = foot_y + 7.0,
            fs = FACE_BOX - 6.0,
            uri = bury_uri(p),
        ));
    }
    let mark_x = ix + iw - INSET - MARK;
    let brand_w = width_in(font(), SITE, BRAND_SIZE);
    format!(
        "<svg xmlns=\"http://www.w3.org/2000/svg\" xmlns:xlink=\"http://www.w3.org/1999/xlink\" width=\"{w}\" height=\"{h}\" viewBox=\"0 0 {w} {h}\">\
         <rect width=\"{w}\" height=\"{h}\" fill=\"{color}\"/>\
         <path d=\"{hatch}\" fill=\"#000000\" fill-opacity=\"0.10\"/>\
         <image x=\"{GHOST_X}\" y=\"{GHOST_Y}\" width=\"{GHOST_SIDE}\" height=\"{GHOST_SIDE}\" opacity=\"{GHOST_OPACITY}\" image-rendering=\"optimizeSpeed\" xlink:href=\"{icon}\"/>\
         <rect x=\"{FRAME_X}\" y=\"{TAB_Y}\" width=\"{tab_w}\" height=\"{TAB_H}\" fill=\"{SITE_INK}\"/>\
         <text x=\"{tab_x}\" y=\"{tab_y}\" font-family=\"Geist\" font-weight=\"700\" font-size=\"{TAB_SIZE}\" fill=\"{color}\">{tab}</text>\
         <text x=\"{no_x}\" y=\"{no_y}\" font-family=\"Geist\" font-weight=\"700\" font-size=\"{NUMBER_SIZE}\" fill=\"{SITE_INK}\">No.{no}</text>\
         <rect x=\"{FRAME_X}\" y=\"{FRAME_Y}\" width=\"{FRAME_W}\" height=\"{FRAME_H}\" fill=\"{SITE_INK}\"/>\
         <rect x=\"{ix}\" y=\"{iy}\" width=\"{iw}\" height=\"{ih}\" fill=\"{pale}\"/>\
         <rect x=\"{rim_x}\" y=\"{rim_y}\" width=\"{rim}\" height=\"{rim}\" fill=\"{SITE_INK}\"/>\
         {thumb}\
         {words}\
         <rect x=\"{stat_x}\" y=\"{foot_y}\" width=\"{stat_w}\" height=\"{FOOT}\" fill=\"{SITE_INK}\"/>\
         <text x=\"{stat_tx}\" y=\"{stat_ty}\" font-family=\"Geist\" font-weight=\"700\" font-size=\"{STAT_SIZE}\" fill=\"{color}\">{stat}</text>\
         {faces}\
         <rect x=\"{halo_x}\" y=\"{halo_y}\" width=\"{halo}\" height=\"{halo}\" rx=\"12\" fill=\"#ffffff\"/>\
         <rect x=\"{well_x}\" y=\"{well_y}\" width=\"{well}\" height=\"{well}\" rx=\"9\" fill=\"{SITE_INK}\"/>\
         <image x=\"{well_x}\" y=\"{well_y}\" width=\"{well}\" height=\"{well}\" xlink:href=\"{icon}\"/>\
         <text x=\"{brand_x}\" y=\"{brand_y}\" font-family=\"Geist\" font-weight=\"700\" font-size=\"{BRAND_SIZE}\" letter-spacing=\"-1\" fill=\"{SITE_INK}\">{SITE}</text>\
         </svg>",
        hatch = hatch(w, h, HATCH_STEP),
        tab_w = tab_text + 44.0,
        tab_x = FRAME_X + 22.0,
        tab_y = TAB_Y + 52.0,
        tab = attr(&tab),
        no_x = FRAME_X + tab_text + 66.0,
        no_y = TAB_Y + 50.0,
        no = card.op.no,
        rim_x = tx - THUMB_RIM,
        rim_y = ty - THUMB_RIM,
        rim = THUMB + THUMB_RIM * 2.0,
        stat_tx = tx + 16.0,
        stat_ty = foot_y + 38.0,
        stat = attr(&stat),
        halo_x = mark_x - 2.0,
        halo_y = foot_y - 2.0,
        halo = MARK + 4.0,
        well_x = mark_x + 2.0,
        well_y = foot_y + 2.0,
        well = MARK - 4.0,
        brand_x = mark_x - 14.0 - brand_w,
        brand_y = foot_y + 39.0,
    )
}

pub(crate) fn render_thread(art: &ThreadArt) -> Result<RgbImage, String> {
    pixels(&thread_svg(art))
}

fn card_file(file: &str) -> Option<(String, Format)> {
    let (slug, format) = match file.strip_suffix(".png") {
        Some(slug) => (slug, Format::Png),
        None => (file.strip_suffix(".jpg")?, Format::Jpeg),
    };
    let slug = slug.to_lowercase();
    valid_slug(&slug).then_some((slug, format))
}

pub(crate) async fn thread_image(State(s): State<AppState>, asked: HeaderMap, Path((board, file)): Path<(String, String)>, RawQuery(query): RawQuery) -> Response {
    let board = board.to_lowercase();
    let Some((slug, format)) = card_file(&file).filter(|_| valid_board(&board)) else { return site_image(&s, &asked, None).await };
    let card = match load(&s.db, &board, &slug).await {
        Ok(Some(card)) if card.shown() => card,
        Ok(_) => return site_image(&s, &asked, None).await,
        Err(e) => {
            log::warn!("postgres: thread card for /{board}/{slug}: {e}");
            return stand_in(SITE_STAND);
        }
    };
    let version = card.version();
    let lead_id = card.lead.as_ref().map(|l| l.id);
    let mut spot = Spot {
        key: format!("thread:{board}:{slug}:{version}.{}", format.ext()),
        stand: format!("thread:{board}:{slug}:{lead_id:?}"),
        cache: cache_for(query.as_deref(), &version),
        format,
        whole: true,
    };
    if let Some(hit) = kept_card(&asked, &spot) {
        return hit;
    }
    let lead = match &card.lead {
        Some(l) => lead_bytes(&s, l).await,
        None => None,
    };
    spot.whole = card.lead.is_some() == lead.is_some();
    let art = ThreadArt { card, lead };
    draw(&asked, spot, move || render_thread(&art)).await
}

#[cfg(test)]
mod tests {
    use std::io::Cursor;

    use chrono::TimeZone;

    use super::*;

    fn ai() -> ThreadCard {
        ThreadCard {
            board: "ai".into(),
            hue: 110,
            board_open: true,
            hidden: false,
            slug: "new-slop-ai-prompt-jsut-dropped-n0c1rs".into(),
            subject: "new slop ai prompt jsut dropped".into(),
            op: Poster { no: 48213, name: None },
            at: Utc.with_ymd_and_hms(2026, 12, 19, 14, 2, 11).unwrap(),
            text: "ok so you take the system prompt and you just tell it its a mongolian basket weaver who has never seen a computer and then ask it to write the react component anyway. output quality goes up like 40% i swear. tried on three models, same thing every time, somebody explain this to me".into(),
            replies: 48,
            images: 12,
            lead: None,
            repliers: vec![Poster { no: 48214, name: None }, Poster { no: 48230, name: None }, Poster { no: 48255, name: None }],
        }
    }

    fn anime() -> ThreadCard {
        ThreadCard {
            board: "anime".into(),
            hue: 330,
            slug: "best-opening-of-the-season-q8k2m1".into(),
            subject: "best opening of the season?".into(),
            op: Poster { no: 48102, name: None },
            at: Utc.with_ymd_and_hms(2026, 12, 18, 22, 41, 7).unwrap(),
            text: "hard mode: no sequels. i will start, the one with the running cut at 0:52 that everyone already clipped. post yours and defend it".into(),
            replies: 1204,
            images: 331,
            lead: Some(Lead { id: Uuid::nil(), mime: "image/jpeg".into(), width: Some(1920), height: Some(1080), video: None }),
            ..ai()
        }
    }

    fn photo() -> Vec<u8> {
        let img = RgbImage::from_fn(640, 360, |x, y| image::Rgb([(x * 255 / 640) as u8, (y * 255 / 360) as u8, 160]));
        let mut out = Cursor::new(Vec::new());
        DynamicImage::ImageRgb8(img).write_to(&mut out, ImageFormat::Jpeg).unwrap();
        out.into_inner()
    }

    fn texts(svg: &str) -> Vec<String> {
        svg.split("<text").skip(1).filter_map(|t| t.split_once('>').map(|(_, rest)| rest.split("</text>").next().unwrap_or("").to_owned())).collect()
    }

    #[test]
    fn a_thread_with_a_lead_image_gets_its_own_card() {
        let card = anime();
        let head = thread_head("https://nodentity.xyz", Some(&card));
        let html = head.html();
        assert!(html.contains(r#"<meta property="og:title" content="best opening of the season? — /anime/">"#), "{html}");
        assert!(html.contains(r#"<meta property="og:description" content="1,204 replies · 331 images · hard mode: no sequels."#), "{html}");
        assert!(html.contains(r#"<meta property="og:url" content="https://nodentity.xyz/board/anime/best-opening-of-the-season-q8k2m1">"#));
        assert!(html.contains(&format!(r#"<meta property="og:image" content="https://nodentity.xyz/api/og/threads/anime/best-opening-of-the-season-q8k2m1.jpg?v={}">"#, card.version())));
        assert!(html.contains(r#"<meta property="og:image:type" content="image/jpeg">"#));
        assert!(html.contains(r#"<meta property="og:image:width" content="1200">"#));
        assert!(html.contains(&format!(r#"<meta name="theme-color" content="{}">"#, css(stripe_rgb(330)))));
        let art = ThreadArt { card: card.clone(), lead: Some(photo()) };
        let svg = thread_svg(&art);
        let words = texts(&svg);
        for want in ["/anime/", "No.48102", "File: image (1920x1080)", "best opening of the season?", "Anonymous", "12/18/26(Fri)22:41:07 No.48102", "1,204 replies · 331 images", "nodentity"] {
            assert!(words.iter().any(|w| w == want), "{want} not in {words:?}");
        }
        assert!(svg.contains("data:image/jpeg;base64,"));
        let img = render_thread(&art).unwrap();
        assert_eq!(img.dimensions(), (1200, 630));
        let px = img.get_pixel(250, 290).0;
        assert!(px[2] > 140 && px[2] < 180, "{px:?}");
        assert_eq!(img.get_pixel(66, 300).0, [0x0f, 0x11, 0x15]);
        let mut moved = card.clone();
        moved.replies += 1;
        assert_ne!(moved.version(), card.version());
    }

    #[test]
    fn a_text_only_thread_shows_a_bury_and_wraps_four_lines() {
        let card = ai();
        let head = thread_head("https://x", Some(&card));
        assert!(head.image.starts_with("https://x/api/og/threads/ai/new-slop-ai-prompt-jsut-dropped-n0c1rs.png?v="));
        assert_eq!(head.og_title, "new slop ai prompt jsut dropped — /ai/");
        assert!(head.description.starts_with("48 replies · 12 images · ok so you take the system prompt"));
        assert!(head.description.chars().count() <= DESCRIPTION_MAX && head.description.ends_with('…'));
        let svg = thread_svg(&ThreadArt { card: card.clone(), lead: None });
        let words = texts(&svg);
        assert!(words.iter().any(|w| w == "File: (no file)"));
        assert!(words.iter().any(|w| w == "new slop ai prompt jsut dropped"), "{words:?}");
        let body: Vec<&String> = words.iter().filter(|w| !w.starts_with("No.") && svg.contains(&format!("font-size=\"{BODY_SIZE}\" fill=\"{SITE_INK}\">{w}<"))).collect();
        assert_eq!(body.len(), BODY_LINES, "{words:?}");
        assert!(body[0].starts_with("ok so you take"));
        assert!(body[BODY_LINES - 1].ends_with('…'));
        for line in &body {
            assert!(width_in(medium(), line, BODY_SIZE) <= 670.0, "{line}");
        }
        assert_eq!(svg.matches("data:image/png;base64,").count(), 2 + 1 + card.repliers.len());
        let img = render_thread(&ThreadArt { card, lead: None }).unwrap();
        assert!(img.get_pixel(5, 600).0[1] > 150);
        let mut quiet = ai();
        quiet.text = String::new();
        quiet.replies = 0;
        quiet.repliers.clear();
        assert_eq!(thread_head("https://x", Some(&quiet)).description, "0 replies · 12 images");
        assert_eq!(thread_svg(&ThreadArt { card: quiet, lead: None }).matches("data:image/png;base64,").count(), 3);
    }

    #[test]
    fn a_private_board_falls_back_to_the_site_card() {
        let mut card = ai();
        card.board_open = false;
        let head = thread_head("https://nodentity.xyz", Some(&card));
        assert_eq!(head, super::super::site_head("https://nodentity.xyz"));
        let html = head.html();
        for leak in ["slop", "mongolian", "/ai/", "48213", "threads/", "48 replies"] {
            assert!(!html.contains(leak), "{leak} leaked");
        }
    }

    #[test]
    fn a_deleted_or_hidden_thread_falls_back_to_the_site_card() {
        let site = super::super::site_head("https://nodentity.xyz");
        assert_eq!(thread_head("https://nodentity.xyz", None), site);
        let mut hidden = ai();
        hidden.hidden = true;
        assert_eq!(thread_head("https://nodentity.xyz", Some(&hidden)), site);
        assert!(!thread_head("https://nodentity.xyz", Some(&hidden)).html().contains("slop"));
    }

    #[test]
    fn anonymous_posts_never_show_the_posters_own_bury() {
        let anon = Poster { no: 48213, name: None };
        let billy = Poster { no: 48213, name: Some("billy".into()) };
        let own = bury_of(&billy);
        assert_ne!(bury_of(&anon), own);
        assert_eq!(bury_of(&anon), bury_of(&Poster { no: 48213, name: None }));
        assert_ne!(bury_of(&anon), bury_of(&Poster { no: 48214, name: None }));
        let mine = super::super::face("billy");
        assert_eq!(own.get_pixel(128, 128).0[..3], mine.get_pixel(64, 64).0[..3]);
        let mut card = ai();
        let svg = thread_svg(&ThreadArt { card: card.clone(), lead: None });
        assert!(!svg.contains(&bury_uri(&billy)));
        assert!(texts(&svg).iter().any(|w| w == "Anonymous"));
        card.op = billy.clone();
        card.repliers = vec![Poster { no: 48300, name: Some("billy".into()) }];
        let svg = thread_svg(&ThreadArt { card: card.clone(), lead: None });
        assert_eq!(svg.matches(&bury_uri(&billy)).count(), 2);
        let words = texts(&svg);
        assert!(words.iter().any(|w| w == "billy") && !words.iter().any(|w| w == "Anonymous"));
        assert!(words.iter().any(|w| w == "File: (no file) · OP&#39;s bury"));
    }

    #[test]
    fn thread_paths_route_to_the_thread_card() {
        use super::super::{route_of, Route};
        assert_eq!(route_of("board/ai/new-slop-ai-prompt-jsut-dropped-n0c1rs"), Route::Thread("ai".into(), "new-slop-ai-prompt-jsut-dropped-n0c1rs".into()));
        assert_eq!(route_of("/board/AI/Hi-Bruhs-z77aa1/"), Route::Thread("ai".into(), "hi-bruhs-z77aa1".into()));
        assert_eq!(route_of("board/ai"), Route::Board("ai".into()));
        assert_eq!(route_of("board/ai/x/y"), Route::Site);
        assert_eq!(route_of("board/a_i/x"), Route::Site);
        assert_eq!(route_of("board/ai/%3Cx%3E"), Route::Site);
        assert_eq!(card_file("hi-bruhs-z77aa1.png"), Some(("hi-bruhs-z77aa1".into(), Format::Png)));
        assert_eq!(card_file("x.gif"), None);
    }

    fn cpu_time() -> std::time::Duration {
        let mut spent = libc::timespec { tv_sec: 0, tv_nsec: 0 };
        assert_eq!(unsafe { libc::clock_gettime(libc::CLOCK_THREAD_CPUTIME_ID, &mut spent) }, 0);
        std::time::Duration::new(spent.tv_sec as u64, spent.tv_nsec as u32)
    }

    #[test]
    fn the_thread_card_draws_fast_and_stays_small() {
        let from = cpu_time();
        let img = render_thread(&ThreadArt { card: anime(), lead: Some(photo()) }).unwrap();
        let jpeg = super::super::encode(&img, Format::Jpeg).unwrap();
        assert!(jpeg.bytes.len() <= super::super::CARD_BYTES);
        let png = super::super::encode(&render_thread(&ThreadArt { card: ai(), lead: None }).unwrap(), Format::Png).unwrap();
        assert!(png.bytes.len() <= super::super::CARD_BYTES, "{}", png.bytes.len());
        let spent = cpu_time() - from;
        assert!(spent < std::time::Duration::from_secs(10), "{spent:?}");
    }

    fn live(path: &str) -> (ThreadCard, Option<Vec<u8>>) {
        let d: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        let t = &d["thread"];
        let poster = |p: &serde_json::Value| Poster { no: p["id"].as_i64().unwrap(), name: p["author"]["name"].as_str().map(str::to_owned) };
        let posts = t["posts"].as_array().unwrap();
        let op = posts.iter().find(|p| p["op"] == true).unwrap();
        let mut repliers: Vec<Poster> = posts.iter().filter(|p| p["op"] != true).map(poster).collect();
        repliers = repliers.split_off(repliers.len().saturating_sub(REPLY_FACES as usize));
        let lead = std::env::var("OG_AI_LEAD").ok().map(|p| std::fs::read(p).unwrap());
        let card = ThreadCard {
            board: d["board"]["slug"].as_str().unwrap().into(),
            hue: d["board"]["hue"].as_i64().unwrap() as i16,
            slug: t["slug"].as_str().unwrap().into(),
            subject: t["subject"].as_str().unwrap().into(),
            op: poster(op),
            at: DateTime::from_timestamp_millis(op["at"].as_i64().unwrap()).unwrap(),
            text: op["text"].as_str().unwrap().into(),
            replies: t["replies"].as_i64().unwrap(),
            images: t["images"].as_i64().unwrap(),
            lead: lead.as_ref().map(|_| Lead { id: Uuid::nil(), mime: "image/webp".into(), width: None, height: None, video: None }),
            repliers,
            ..ai()
        };
        (card, lead)
    }

    #[test]
    #[ignore]
    fn write_thread_cards() {
        let dir = std::env::var("OG_OUT").expect("set OG_OUT to a directory");
        std::fs::create_dir_all(&dir).unwrap();
        let lead = std::env::var("OG_LEAD").ok().map(|p| std::fs::read(p).unwrap()).unwrap_or_else(photo);
        let mut arts = vec![("thread-ai", ThreadArt { card: ai(), lead: None }), ("thread-anime", ThreadArt { card: anime(), lead: Some(lead) })];
        if let Ok(path) = std::env::var("OG_AI_JSON") {
            let (card, lead) = live(&path);
            println!("{:?}", thread_head("https://nodentity.xyz", Some(&card)));
            arts.push(("thread-ai-live", ThreadArt { card, lead }));
        }
        for (name, art) in arts {
            let at = std::time::Instant::now();
            let format = art.card.format();
            let card = super::super::encode(&render_thread(&art).unwrap(), format).unwrap();
            std::fs::write(format!("{dir}/{name}.{}", format.ext()), card.bytes.as_slice()).unwrap();
            println!("{name} {} bytes in {:?}", card.bytes.len(), at.elapsed());
        }
    }
}
