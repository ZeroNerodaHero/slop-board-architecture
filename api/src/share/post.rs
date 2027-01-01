use axum::extract::{Path, RawQuery, State};
use axum::http::HeaderMap;
use axum::response::Response;
use chrono::{DateTime, Utc};
use image::imageops::FilterType;
use image::{ImageFormat, RgbImage};
use sqlx::PgPool;
use uuid::Uuid;

use super::thread::{
    bury_uri, inks, lead_bytes, lines, megabytes, sheet, thread_card, valid_board, valid_slug, Lead, Poster, BODY_GAP, COLUMN_END, COLUMN_GAP, DESCRIPTION_MAX, FOOT_Y, PICTURE_X, PICTURE_Y, TEXT_READ,
    THUMB, TITLE_MAX,
};
use super::{attr, cache_for, clip, css, data_uri, decode, draw, ellipsize, fingerprint, flat, font, medium, pixels, site_image, stand_in, stripe_rgb, turn_for, width_in, Format, Head, Spot, SITE, SITE_INK, SITE_STAND};
use crate::AppState;

const POST_RENDER: &str = "1";
const NO_DIGITS: usize = 15;
const SUBJECT_ROOM: usize = 24;
const WIDEST: f32 = 640.0;
const FILE_SIZE: f32 = 20.0;
const SUBJECT_SMALL: f32 = 32.0;
const SUBJECT_BIG: f32 = 42.0;
const SUBJECT_BIG_LINE: f32 = 48.0;
const SUBJECT_BIG_LINES: usize = 4;
const NAME_SIZE: f32 = 26.0;
const DATE_SIZE: f32 = 22.0;
const WORD_SIZES: [f32; 5] = [48.0, 40.0, 34.0, 30.0, 26.0];
const WORD_LINE: f32 = 1.27;
const SHOWABLE: &str = "i.posted_kind = 'public' AND NOT i.nsfw AND NOT i.graphic AND NOT EXISTS (SELECT 1 FROM media_removed r WHERE r.id = i.id)";

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Paper {
    pub(crate) kind: String,
    pub(crate) name: String,
    pub(crate) bytes: i32,
    pub(crate) pages: Option<i32>,
}

#[derive(Clone, Debug)]
pub(crate) struct PostCard {
    pub(crate) board: String,
    pub(crate) hue: i16,
    pub(crate) shown: bool,
    pub(crate) slug: String,
    pub(crate) subject: String,
    pub(crate) by: Poster,
    pub(crate) at: DateTime<Utc>,
    pub(crate) text: String,
    pub(crate) lead: Option<Lead>,
    pub(crate) pictures: usize,
    pub(crate) file: Option<Paper>,
    pub(crate) voice_ms: Option<i32>,
}

impl PostCard {
    fn format(&self) -> Format {
        if self.lead.is_some() { Format::Jpeg } else { Format::Png }
    }

    fn who(&self) -> &str {
        self.by.name.as_deref().unwrap_or("anonymous")
    }

    fn words(&self) -> String {
        let text = flat(&super::about::plain(&flat(&self.text)));
        text.split(' ').filter(|word| !names_a_post(word)).collect::<Vec<_>>().join(" ")
    }

    fn holds(&self) -> String {
        match (&self.lead, &self.file) {
            (Some(lead), _) if lead.video.is_some() => "a video".to_owned(),
            (Some(_), _) if self.pictures > 1 => format!("{} pictures", self.pictures),
            (Some(_), _) => "a picture".to_owned(),
            (None, Some(file)) if file.kind == "video" => "a video".to_owned(),
            (None, Some(_)) => "a file".to_owned(),
            (None, None) if self.voice_ms.is_some() => "a voice message".to_owned(),
            (None, None) => "a comment".to_owned(),
        }
    }

    fn file_line(&self) -> Option<String> {
        let size = |lead: &Lead| lead.width.zip(lead.height).map(|(w, h)| format!("{w}x{h}"));
        if let Some(lead) = &self.lead {
            return Some(match (&lead.video, size(lead)) {
                (Some((name, bytes)), Some(size)) => format!("File: {} ({}, {size})", flat(name), megabytes(*bytes)),
                (Some((name, bytes)), None) => format!("File: {} ({})", flat(name), megabytes(*bytes)),
                (None, Some(size)) => format!("File: image ({size})"),
                (None, None) => "File: image".to_owned(),
            });
        }
        if let Some(file) = &self.file {
            let pages = match file.pages {
                Some(1) => ", 1 page".to_owned(),
                Some(n) => format!(", {n} pages"),
                None => String::new(),
            };
            return Some(format!("File: {} ({}{pages})", flat(&file.name), megabytes(file.bytes)));
        }
        self.voice_ms.map(|ms| {
            let secs = (i64::from(ms.max(0)) + 500) / 1000;
            format!("Voice message ({}:{:02})", secs / 60, secs % 60)
        })
    }

    fn time(&self) -> String {
        self.at.format("%m/%d/%y(%a)%H:%M:%S").to_string()
    }

    pub(crate) fn version(&self) -> String {
        let lead = self.lead.as_ref().map_or_else(String::new, |l| l.id.to_string());
        fingerprint(&[
            "post",
            POST_RENDER,
            &self.board,
            &self.hue.to_string(),
            &self.slug,
            &flat(&self.subject),
            &self.by.no.to_string(),
            self.by.name.as_deref().unwrap_or(""),
            &self.time(),
            &self.words(),
            &lead,
            &self.file_line().unwrap_or_default(),
        ])
    }
}

fn names_a_post(word: &str) -> bool {
    word.strip_prefix(">>").is_some_and(|no| !no.is_empty() && no.bytes().all(|b| b.is_ascii_digit()))
}

pub(crate) fn valid_no(raw: &str) -> Option<i64> {
    let digits = (1..=NO_DIGITS).contains(&raw.len()) && raw.bytes().all(|b| b.is_ascii_digit());
    raw.parse().ok().filter(|no| digits && *no > 0)
}

pub(crate) fn post_head(origin: &str, card: &PostCard) -> Head {
    if !card.shown {
        return super::site_head(origin);
    }
    let board = format!("/{}/", card.board);
    let around = format!("{} on “” — {board}", card.who()).chars().count();
    let og_title = format!("{} on “{}” — {board}", card.who(), clip(&card.subject, TITLE_MAX.saturating_sub(around).max(SUBJECT_ROOM)));
    let words = card.words();
    let lead = if words.is_empty() { format!("{} in a thread on {board}", card.holds()) } else { words };
    let path = format!("{}/{}/{}", card.board, card.slug, card.by.no);
    Head {
        title: format!("{og_title} · {SITE}"),
        og_title,
        description: clip(&lead, DESCRIPTION_MAX),
        url: format!("{origin}/board/{path}"),
        image: format!("{origin}/api/og/threads/{path}.{}?v={}", card.format().ext(), card.version()),
        sized: true,
        theme: Some(css(stripe_rgb(card.hue))),
        image_only: false,
    }
}

type PostRow = (String, i16, bool, String, String, i64, Option<String>, DateTime<Utc>, String, Uuid, Option<i32>);
type FileRow = (String, String, i32, Option<i32>, Option<i16>, Option<i32>, Option<i32>, bool, Option<Uuid>, Option<String>, Option<i32>, Option<i32>);

pub(crate) async fn load(db: &PgPool, board: &str, slug: &str, no: i64) -> Result<Option<PostCard>, sqlx::Error> {
    let row: Option<PostRow> = sqlx::query_as(
        "SELECT b.slug, b.hue, b.archived_at IS NULL AND (t.archived_at IS NULL OR t.archive_reason <> 'admin'), t.slug, t.subject,
                p.public_id, CASE WHEN p.as_account THEN COALESCE(u.name, 'deleted') END, p.created_at, left(p.body, $4), p.id,
                (SELECT a.duration_ms FROM chat_audio a WHERE a.id = p.audio_id AND a.posted_kind = 'public'
                   AND NOT EXISTS (SELECT 1 FROM media_removed r WHERE r.id = a.id))
         FROM board_posts p JOIN board_threads t ON t.id = p.thread_id JOIN boards b ON b.id = t.board_id
         LEFT JOIN users u ON p.as_account AND u.id = p.author_id
         WHERE p.public_id = $3 AND NOT p.is_op AND t.slug = $2 AND b.slug = $1",
    )
    .bind(board)
    .bind(slug)
    .bind(no)
    .bind(TEXT_READ)
    .fetch_optional(db)
    .await?;
    let Some((board, hue, shown, slug, subject, no, name, at, text, id, voice_ms)) = row else { return Ok(None) };
    let mut card = PostCard { board, hue, shown, slug, subject, by: Poster { no, name }, at, text, lead: None, pictures: 0, file: None, voice_ms };
    if !shown {
        return Ok(Some(card));
    }
    let pictures: Vec<(Uuid, String, Option<i32>, Option<i32>)> = sqlx::query_as(&format!(
        "SELECT i.id, i.mime, i.width, i.height FROM board_post_images p JOIN chat_images i ON i.id = p.image_id
         WHERE p.post_id = $1 AND {SHOWABLE} ORDER BY p.position",
    ))
    .bind(id)
    .fetch_all(db)
    .await?;
    let file: Option<FileRow> = sqlx::query_as(&format!(
        "SELECT f.kind, f.name, f.bytes, f.pages, f.position, f.width, f.height, f.poster IS NOT NULL, i.id, i.mime, i.width, i.height
         FROM board_post_files f LEFT JOIN chat_images i ON i.id = f.poster AND {SHOWABLE}
         WHERE f.post_id = $1 AND f.posted_at IS NOT NULL
           AND NOT EXISTS (SELECT 1 FROM media_removed r WHERE r.id = f.id) AND NOT EXISTS (SELECT 1 FROM media_removed r WHERE r.id = f.video_id)",
    ))
    .bind(id)
    .fetch_optional(db)
    .await?;
    card.pictures = pictures.len();
    let picture = pictures.into_iter().next().map(|(id, mime, width, height)| Lead { id, mime, width, height, video: None });
    let Some((kind, name, bytes, pages, position, w, h, postered, poster, mime, pw, ph)) = file else {
        card.lead = picture;
        return Ok(Some(card));
    };
    let video = poster.zip(mime).map(|(id, mime)| Lead { id, mime, width: w.or(pw), height: h.or(ph), video: Some((name.clone(), bytes)) });
    if !postered || video.is_some() {
        card.file = Some(Paper { kind, name, bytes, pages });
    }
    card.lead = if position == Some(0) { video.or(picture) } else { picture.or(video) };
    Ok(Some(card))
}

pub(crate) struct PostArt {
    pub(crate) card: PostCard,
    pub(crate) lead: Option<Vec<u8>>,
}

fn line(x: f32, y: f32, bold: bool, size: f32, fill: &str, words: &str) -> String {
    let weight = if bold { 700 } else { 500 };
    format!("<text x=\"{x}\" y=\"{y}\" font-family=\"Geist\" font-weight=\"{weight}\" font-size=\"{size}\" fill=\"{fill}\">{}</text>", attr(words))
}

fn sized_words(words: &str, wide: f32, high: f32) -> (Vec<String>, f32) {
    let most = |size: f32| (high / (size * WORD_LINE)) as usize;
    let whole = |size: f32| words.split(' ').all(|word| width_in(medium(), word, size) <= wide);
    let least = WORD_SIZES[WORD_SIZES.len() - 1];
    for size in WORD_SIZES {
        let all = super::about::wrap(medium(), words, size, wide);
        if all.len() <= most(size) && whole(size) {
            return (all, size);
        }
    }
    (lines(medium(), words, least, wide, most(least)), least)
}

pub(crate) fn post_svg(art: &PostArt) -> String {
    let card = &art.card;
    let (dark, mid) = inks(card.hue);
    let held = card.file_line();
    let told = held.as_deref().filter(|_| card.lead.is_none() && card.words().is_empty()).map(|line| line.trim_start_matches("File: ").to_owned());
    let said = told.clone().unwrap_or_else(|| card.words());
    let picture = art.lead.as_deref().and_then(decode);
    let across = match &picture {
        Some(img) if said.is_empty() => (THUMB * img.width() as f32 / img.height().max(1) as f32).round().clamp(THUMB, WIDEST),
        _ => THUMB,
    };
    let drawn = picture.and_then(|img| data_uri(&img.resize_to_fill(across as u32, THUMB as u32, FilterType::CatmullRom), ImageFormat::Png));
    let (uri, sharp) = match drawn {
        Some(uri) => (uri, ""),
        None => (bury_uri(&card.by), " image-rendering=\"optimizeSpeed\""),
    };
    let mut inside = format!("<image x=\"{PICTURE_X}\" y=\"{PICTURE_Y}\" width=\"{across}\" height=\"{THUMB}\"{sharp} xlink:href=\"{uri}\"/>");
    let cx = PICTURE_X + across + COLUMN_GAP;
    let column = COLUMN_END - cx;
    let mut y = PICTURE_Y - 8.0;
    if let Some(file) = held.filter(|_| told.is_none()) {
        y += 30.0;
        inside.push_str(&line(cx, y, false, FILE_SIZE, &mid, &ellipsize(medium(), &file, FILE_SIZE, column)));
    }
    let subject = format!("Re: {}", flat(&card.subject));
    if said.is_empty() {
        y += 8.0;
        for part in lines(font(), &subject, SUBJECT_BIG, column, SUBJECT_BIG_LINES) {
            y += SUBJECT_BIG_LINE;
            inside.push_str(&line(cx, y, true, SUBJECT_BIG, SITE_INK, &part));
        }
    } else {
        y += 40.0;
        inside.push_str(&line(cx, y, true, SUBJECT_SMALL, &mid, &ellipsize(font(), &subject, SUBJECT_SMALL, column)));
    }
    y += 40.0;
    let name = card.by.name.clone().unwrap_or_else(|| "Anonymous".to_owned());
    let stamps = [format!("{} No.{}", card.time(), card.by.no), card.time()];
    let beside = |name: &str| cx + width_in(font(), name, NAME_SIZE) + 14.0;
    let short = ellipsize(font(), &name, NAME_SIZE, column / 2.0);
    match stamps.iter().find(|s| width_in(medium(), s, DATE_SIZE) <= COLUMN_END - beside(&short)) {
        Some(stamp) => {
            inside.push_str(&line(cx, y, true, NAME_SIZE, &dark, &short));
            inside.push_str(&line(beside(&short), y, false, DATE_SIZE, &mid, stamp));
        }
        None => {
            inside.push_str(&line(cx, y, true, NAME_SIZE, &dark, &ellipsize(font(), &name, NAME_SIZE, column)));
            y += 30.0;
            inside.push_str(&line(cx, y, false, DATE_SIZE, &mid, &card.time()));
        }
    }
    if !said.is_empty() {
        y += 14.0;
        let (all, size) = sized_words(&said, column, FOOT_Y - BODY_GAP - y);
        for part in all {
            y += (size * WORD_LINE).floor();
            inside.push_str(&line(cx, y, false, size, SITE_INK, &part));
        }
    }
    sheet(card.hue, &card.board, card.by.no, across, &inside)
}

pub(crate) fn render_post(art: &PostArt) -> Result<RgbImage, String> {
    pixels(&post_svg(art))
}

fn post_file(file: &str) -> Option<(i64, Format)> {
    let (no, format) = match file.strip_suffix(".png") {
        Some(no) => (no, Format::Png),
        None => (file.strip_suffix(".jpg")?, Format::Jpeg),
    };
    Some((valid_no(no)?, format))
}

pub(crate) async fn post_image(State(s): State<AppState>, asked: HeaderMap, Path((board, slug, file)): Path<(String, String, String)>, RawQuery(query): RawQuery) -> Response {
    let (board, slug) = (board.to_lowercase(), slug.to_lowercase());
    let Some((no, format)) = post_file(&file).filter(|_| valid_board(&board) && valid_slug(&slug)) else { return site_image(&s, &asked, None).await };
    let card = match load(&s.db, &board, &slug, no).await {
        Ok(Some(card)) if card.shown => card,
        Ok(Some(_)) => return site_image(&s, &asked, None).await,
        Ok(None) => return thread_card(&s, &asked, &board, &slug, format, None).await,
        Err(e) => {
            log::warn!("postgres: comment card for /{board}/{slug}/{no}: {e}");
            return stand_in(SITE_STAND);
        }
    };
    let version = card.version();
    let key = format!("post:{no}:{version}.{}", format.ext());
    let mut spot = Spot { stand: key.clone(), key, cache: cache_for(query.as_deref(), &version), format, whole: true };
    let turn = match turn_for(&asked, &spot).await {
        Ok(turn) => turn,
        Err(res) => return res,
    };
    let lead = match &card.lead {
        Some(l) => turn.load(lead_bytes(&s, l)).await,
        None => None,
    };
    spot.whole = card.lead.is_some() == lead.is_some();
    let art = PostArt { card, lead };
    draw(turn, spot, move || render_post(&art)).await
}

#[cfg(test)]
mod tests {
    use std::io::Cursor;

    use axum::body::to_bytes;
    use axum::http::{header, StatusCode};
    use chrono::TimeZone;
    use image::DynamicImage;

    use super::super::thread::bury_of;
    use super::super::{head_for, route_of, site_head, Route, CURRENT_CACHE, IMAGE_CACHE};
    use super::*;

    const ORIGIN: &str = "https://nodentity.xyz";

    fn said() -> PostCard {
        PostCard {
            board: "linux".into(),
            hue: 142,
            shown: true,
            slug: "which-distro-for-an-old-laptop-k2m9".into(),
            subject: "which distro for an old laptop".into(),
            by: Poster { no: 44, name: None },
            at: Utc.with_ymd_and_hms(2026, 12, 29, 16, 35, 8).unwrap(),
            text: ">>41\nput debian on it and forget it exists. mine has been running the same install since 2014 and the only thing that ever broke was the hinge".into(),
            lead: None,
            pictures: 0,
            file: None,
            voice_ms: None,
        }
    }

    fn pictured() -> PostCard {
        PostCard { text: String::new(), lead: Some(Lead { id: Uuid::nil(), mime: "image/webp".into(), width: Some(1060), height: Some(596), video: None }), pictures: 1, ..said() }
    }

    fn filmed() -> PostCard {
        let mut card = pictured();
        card.lead.as_mut().unwrap().video = Some(("boot.mp4".into(), 3_900_000));
        card.file = Some(Paper { kind: "video".into(), name: "boot.mp4".into(), bytes: 3_900_000, pages: None });
        card.pictures = 0;
        card
    }

    fn filed() -> PostCard {
        PostCard { text: String::new(), file: Some(Paper { kind: "pdf".into(), name: "install notes.pdf".into(), bytes: 1_300_000, pages: Some(12) }), ..said() }
    }

    fn spoken() -> PostCard {
        PostCard { text: String::new(), voice_ms: Some(72_400), ..said() }
    }

    fn named(card: PostCard) -> PostCard {
        PostCard { by: Poster { no: 44, name: Some("billy".into()) }, ..card }
    }

    fn kinds() -> Vec<(&'static str, PostCard)> {
        let brief = PostCard { text: "debian".into(), ..said() };
        let both = PostCard { text: "this one, it even has the sticker".into(), ..pictured() };
        vec![("text", said()), ("brief", brief), ("picture", pictured()), ("both", both), ("video", filmed()), ("file", filed()), ("voice", spoken()), ("named", named(pictured()))]
    }

    fn photo(w: u32, h: u32) -> Vec<u8> {
        let img = RgbImage::from_fn(w, h, |x, y| image::Rgb([(x * 255 / w) as u8, (y * 255 / h) as u8, 160]));
        let mut out = Cursor::new(Vec::new());
        DynamicImage::ImageRgb8(img).write_to(&mut out, ImageFormat::Jpeg).unwrap();
        out.into_inner()
    }

    fn art(card: PostCard) -> PostArt {
        let lead = card.lead.as_ref().map(|_| photo(1060, 596));
        PostArt { card, lead }
    }

    fn drawn(svg: &str) -> Vec<(f32, f32, f32, String)> {
        svg.split("<text ")
            .skip(1)
            .map(|t| {
                let (tag, rest) = t.split_once('>').unwrap();
                let of = |name: &str| tag.split_once(&format!("{name}=\"")).unwrap().1.split('"').next().unwrap().parse::<f32>().unwrap();
                let text = rest.split("</text>").next().unwrap().replace("&#39;", "'").replace("&gt;", ">");
                let f = if of("font-weight") > 600.0 { font() } else { medium() };
                (of("x"), of(" y"), width_in(f, &text, of("font-size")), text)
            })
            .collect()
    }

    fn texts(card: PostCard) -> Vec<String> {
        drawn(&post_svg(&art(card))).into_iter().map(|line| line.3).collect()
    }

    #[test]
    fn a_comment_gets_a_card_of_its_own() {
        let card = said();
        let head = post_head(ORIGIN, &card);
        assert_eq!(head.og_title, "anonymous on “which distro for an old laptop” — /linux/");
        assert_eq!(head.title, format!("{} · nodentity", head.og_title));
        assert!(head.description.starts_with("put debian on it and forget it exists."), "{}", head.description);
        assert_eq!(head.url, "https://nodentity.xyz/board/linux/which-distro-for-an-old-laptop-k2m9/44");
        assert_eq!(head.image, format!("https://nodentity.xyz/api/og/threads/linux/which-distro-for-an-old-laptop-k2m9/44.png?v={}", card.version()));
        let words = texts(card);
        for want in ["/linux/", "No.44", "Anonymous", "12/29/26(Tue)16:35:08 No.44", "Re: which distro for an old laptop", "nodentity"] {
            assert!(words.iter().any(|w| w == want), "{want} not in {words:?}");
        }
        assert!(!words.iter().any(|w| w.contains(">>41") || w.starts_with("File")), "{words:?}");
    }

    #[test]
    fn every_kind_of_comment_says_what_it_holds() {
        let two = PostCard { pictures: 2, ..pictured() };
        let bare = PostCard { text: ">>41".into(), ..said() };
        let unpostered = PostCard { file: Some(Paper { kind: "video".into(), name: "boot.mp4".into(), bytes: 900, pages: None }), ..filed() };
        for (card, says, line, ext) in [
            (pictured(), "a picture", Some("File: image (1060x596)"), "jpg"),
            (two, "2 pictures", Some("File: image (1060x596)"), "jpg"),
            (filmed(), "a video", Some("File: boot.mp4 (3.7 MB, 1060x596)"), "jpg"),
            (unpostered, "a video", Some("File: boot.mp4 (1 KB)"), "png"),
            (filed(), "a file", Some("File: install notes.pdf (1.2 MB, 12 pages)"), "png"),
            (spoken(), "a voice message", Some("Voice message (1:12)"), "png"),
            (bare, "a comment", None, "png"),
        ] {
            let head = post_head(ORIGIN, &card);
            assert_eq!(head.description, format!("{says} in a thread on /linux/"));
            assert!(head.image.contains(&format!("/44.{ext}?v=")), "{}", head.image);
            assert_eq!(card.file_line().as_deref(), line);
            let words = texts(PostCard { subject: "hi".into(), ..card }).join(" ");
            assert!(line.is_none_or(|line| words.contains(line.trim_start_matches("File: "))), "{line:?} not in {words:?}");
        }
    }

    #[test]
    fn a_picture_alone_is_drawn_wide_and_one_with_words_is_square() {
        let at = |card: PostCard| post_svg(&art(card)).split_once("<image x=\"96\" y=\"140\" width=\"").unwrap().1.split('"').next().unwrap().to_owned();
        assert_eq!(at(pictured()), "640");
        assert_eq!(at(PostCard { text: "look".into(), ..pictured() }), "410");
        let tall = PostArt { card: pictured(), lead: Some(photo(300, 900)) };
        assert!(post_svg(&tall).contains("<image x=\"96\" y=\"140\" width=\"410\""));
        let unread = PostArt { card: pictured(), lead: None };
        assert!(post_svg(&unread).contains(&bury_uri(&unread.card.by)));
    }

    #[test]
    fn short_words_are_drawn_larger() {
        let size = |text: &str| sized_words(text, 572.0, 200.0).1;
        assert_eq!(size("debian"), 48.0);
        assert!(size("put debian on it and forget it exists, mine has been running the same install since 2014") < 48.0);
        let (all, least) = sized_words(&"some words that go on ".repeat(40), 572.0, 200.0);
        assert_eq!((all.len(), least), (6, 26.0));
        assert!(all.last().unwrap().ends_with('…'));
    }

    #[test]
    fn long_words_stay_inside_the_frame() {
        let long = |n: usize| "W".repeat(n);
        let names = [None, Some(long(32)), Some("a fairly long account name".to_owned())];
        let subjects = ["hi".to_owned(), long(80), "why does every long subject on this board need two whole lines and then some".to_owned()];
        for (name, subject) in names.into_iter().zip(subjects) {
            for text in [String::new(), long(600), "some words that go on and on ".repeat(20)] {
                for mut card in [filmed(), filed()] {
                    (card.subject, card.by.name, card.text) = (subject.clone(), name.clone(), text.clone());
                    card.by.no = 123_456_789;
                    if let Some(lead) = card.lead.as_mut() {
                        lead.video = Some((format!("{}.mp4", long(90)), 3_900_000));
                    }
                    let svg = post_svg(&art(card));
                    let from = if svg.contains("<image x=\"96\" y=\"140\" width=\"640\"") { 640.0 } else { 410.0 } + PICTURE_X + COLUMN_GAP;
                    let inside: Vec<_> = drawn(&svg).into_iter().filter(|(_, y, _, text)| *y > 116.0 && text != SITE).collect();
                    assert!(inside.len() >= 4, "{inside:?}");
                    for (x, y, w, line) in inside {
                        assert!(x >= from && x + w <= COLUMN_END + 0.5, "{x} + {w}: {line}");
                        assert!(y <= FOOT_Y - BODY_GAP + 0.5, "{y}: {line}");
                    }
                }
            }
        }
    }

    #[test]
    fn a_long_name_and_subject_still_leave_both_in_the_title() {
        let card = PostCard { subject: "why does every long subject on this board need so many words".into(), by: Poster { no: 44, name: Some("n".repeat(32)) }, ..said() };
        let title = post_head(ORIGIN, &card).og_title;
        assert!(title.starts_with(&"n".repeat(32)) && title.contains("“why does every long sub") && title.ends_with("…” — /linux/"), "{title}");
    }

    #[test]
    fn an_anonymous_comment_never_shows_its_writer() {
        let (anon, own) = (said(), named(said()));
        let html = post_head(ORIGIN, &anon).html();
        assert!(html.contains("anonymous on") && !html.contains("billy"));
        assert!(!post_svg(&art(anon.clone())).contains(&bury_uri(&own.by)));
        assert_eq!(bury_of(&anon.by), bury_of(&Poster { no: 44, name: None }));
        assert!(post_head(ORIGIN, &own).og_title.starts_with("billy on “"));
        let svg = post_svg(&art(own.clone()));
        assert!(svg.contains(&bury_uri(&own.by)) && svg.contains(">billy<") && !svg.contains("Anonymous"));
    }

    #[test]
    fn a_changed_comment_gets_a_new_address() {
        let first = said().version();
        let mut others = vec![named(said()), pictured(), filed(), spoken()];
        others.push(PostCard { text: "other words".into(), ..said() });
        others.push(PostCard { subject: "other".into(), ..said() });
        others.push(PostCard { hue: 3, ..said() });
        for other in &others {
            assert_ne!(other.version(), first);
        }
        assert_ne!(filmed().version(), pictured().version());
    }

    #[test]
    fn a_hidden_comment_has_the_site_card() {
        let card = PostCard { shown: false, ..named(pictured()) };
        let head = post_head(ORIGIN, &card);
        assert_eq!(head, site_head(ORIGIN));
        for leak in ["distro", "billy", "linux", "threads/", "44"] {
            assert!(!head.html().contains(leak), "{leak} leaked");
        }
    }

    #[test]
    fn comment_paths_route_to_the_comment_card() {
        let post = |no| Route::Post("linux".into(), "why-debian-is".into(), no);
        assert_eq!(route_of("board/linux/why-debian-is/44"), post(44));
        assert_eq!(route_of("/board/Linux/Why-Debian-Is/44/"), post(44));
        for other in ["board/linux/why-debian-is/x", "board/linux/why-debian-is/0", "board/linux/why-debian-is/-4", "board/linux/why-debian-is/+4", "board/linux/why-debian-is/1234567890123456", "board/linux/why-debian-is/44/5", "board/li_nux/x/44"] {
            assert_eq!(route_of(other), Route::Site, "{other}");
        }
        assert_eq!(post_file("44.png"), Some((44, Format::Png)));
        assert_eq!(post_file("44.jpg"), Some((44, Format::Jpeg)));
        assert_eq!(post_file("44.gif"), None);
        assert_eq!(post_file("x.png"), None);
    }

    #[test]
    fn every_comment_card_stays_small() {
        for (name, card) in kinds() {
            let format = card.format();
            let img = render_post(&art(card)).unwrap();
            assert_eq!(img.dimensions(), (1200, 630));
            let bytes = super::super::encode(&img, format).unwrap().bytes.len();
            assert!(bytes <= super::super::CARD_BYTES, "{name}: {bytes}");
        }
    }

    #[test]
    #[ignore]
    fn write_comment_cards() {
        let dir = std::env::var("OG_OUT").expect("set OG_OUT to a directory");
        std::fs::create_dir_all(&dir).unwrap();
        let lead = std::env::var("OG_LEAD").ok().map(|p| std::fs::read(p).unwrap());
        for (name, card) in kinds() {
            let format = card.format();
            let mut art = art(card);
            art.lead = art.lead.map(|own| lead.clone().unwrap_or(own));
            let card = super::super::encode(&render_post(&art).unwrap(), format).unwrap();
            std::fs::write(format!("{dir}/comment-{name}.{}", format.ext()), card.bytes.as_slice()).unwrap();
        }
    }

    #[test]
    fn a_comment_with_odd_signs_is_drawn() {
        let odd = super::super::tests::ODD;
        render_post(&art(PostCard { text: odd.into(), ..said() })).unwrap();
        render_post(&art(PostCard { subject: odd.into(), ..said() })).unwrap();
    }

    struct Bed {
        s: AppState,
        board: Uuid,
        slug: String,
        thread: Uuid,
        name: String,
        user: Uuid,
        pictures: Vec<Uuid>,
        videos: Vec<Uuid>,
        voices: Vec<Uuid>,
    }

    impl Bed {
        async fn new(tag: &str) -> Bed {
            let s = crate::test_state(crate::auth::tests::test_db().await, crate::shield::Config::from_vars(|_| None)).await;
            let slug = format!("{tag}{}", std::process::id());
            let user = crate::auth::tests::row(&s.db, &format!("writer-{slug}"), Some("h")).await;
            let board: Uuid = sqlx::query_scalar("INSERT INTO boards (slug, name, hue, slot_cap, bump_limit, post_max, position) VALUES ($1, $1, 96, 10, 10, 100, 78) RETURNING id").bind(&slug).fetch_one(&s.db).await.unwrap();
            let mut bed = Bed { s, board, name: format!("thread-{slug}"), slug, thread: Uuid::nil(), user, pictures: vec![], videos: vec![], voices: vec![] };
            bed.thread = bed.thread_named(&bed.name.clone()).await;
            bed
        }

        async fn thread_named(&mut self, slug: &str) -> Uuid {
            let picture = self.picture().await;
            let db = &self.s.db;
            let thread: Uuid = sqlx::query_scalar("INSERT INTO board_threads (board_id, slug, subject, poster_hash, bump_limit, auto_archive, thumb_image_id) VALUES ($1, $2, 'old laptops', '\\x01', 10, true, $3) RETURNING id").bind(self.board).bind(slug).bind(picture).fetch_one(db).await.unwrap();
            sqlx::query("INSERT INTO board_anons (thread_id, poster_hash, anon) VALUES ($1, '\\x01', 'a1')").bind(thread).execute(db).await.unwrap();
            sqlx::query("INSERT INTO board_posts (thread_id, poster_hash, anon, body, is_op, image_id) VALUES ($1, '\\x01', 'a1', 'opening words', true, $2)").bind(thread).bind(picture).execute(db).await.unwrap();
            thread
        }

        async fn picture(&mut self) -> Uuid {
            let id = crate::boards::fresh_id();
            sqlx::query("INSERT INTO chat_images (id, mime, posted_kind, posted_at, width, height) VALUES ($1, 'image/webp', 'public', now(), 1060, 596)").bind(id).execute(&self.s.db).await.unwrap();
            self.pictures.push(id);
            id
        }

        async fn post(&self, thread: Uuid, body: &str, named: bool) -> (Uuid, i64) {
            sqlx::query_as("INSERT INTO board_posts (thread_id, author_id, poster_hash, anon, body, as_account) VALUES ($1, $2, '\\x01', 'a1', $3, $4) RETURNING id, public_id").bind(thread).bind(self.user).bind(body).bind(named).fetch_one(&self.s.db).await.unwrap()
        }

        async fn attach(&self, post: Uuid, picture: Uuid, position: i16) {
            sqlx::query("INSERT INTO board_post_images (post_id, image_id, position) VALUES ($1, $2, $3)").bind(post).bind(picture).bind(position).execute(&self.s.db).await.unwrap();
        }

        async fn film(&mut self, post: Uuid, poster: Uuid, position: i16) -> Uuid {
            let video: Uuid = sqlx::query_scalar("INSERT INTO chat_videos (id, mime, bytes, duration_ms, poster, posted_kind, posted_at) VALUES (gen_random_uuid(), 'video/mp4', 10, 1000, $1, 'public', now()) RETURNING id").bind(poster).fetch_one(&self.s.db).await.unwrap();
            self.videos.push(video);
            sqlx::query("INSERT INTO board_post_files (kind, mime, name, bytes, video_id, poster, post_id, posted_at, position) VALUES ('video', 'video/mp4', 'secret-clip.mp4', 2048, $1, $2, $3, now(), $4)").bind(video).bind(poster).bind(post).bind(position).execute(&self.s.db).await.unwrap();
            video
        }

        async fn run(&self, sql: &str, id: Uuid) {
            sqlx::query(sql).bind(id).execute(&self.s.db).await.unwrap();
        }

        async fn card(&self, no: i64) -> PostCard {
            load(&self.s.db, &self.slug, &self.name, no).await.unwrap().unwrap()
        }

        async fn page(&self, no: i64) -> String {
            let res = head_for(&self.s, &HeaderMap::new(), &format!("board/{}/{}/{no}", self.slug, self.name), None).await;
            assert_eq!(res.status(), StatusCode::OK);
            String::from_utf8(to_bytes(res.into_body(), usize::MAX).await.unwrap().to_vec()).unwrap()
        }

        async fn file(&self, no: i64, query: Option<&str>) -> (String, String, String) {
            let res = post_image(State(self.s.clone()), HeaderMap::new(), Path((self.slug.clone(), self.name.clone(), format!("{no}.png"))), RawQuery(query.map(str::to_owned))).await;
            assert_eq!(res.status(), StatusCode::OK);
            let of = |name: header::HeaderName| res.headers()[name].to_str().unwrap().to_owned();
            (of(header::ETAG), of(header::CACHE_CONTROL), of(header::CONTENT_TYPE))
        }

        async fn clear(self) {
            let db = &self.s.db;
            for sql in [
                "DELETE FROM board_post_files WHERE post_id IN (SELECT p.id FROM board_posts p JOIN board_threads t ON t.id = p.thread_id WHERE t.board_id = $1)",
                "DELETE FROM board_post_images WHERE post_id IN (SELECT p.id FROM board_posts p JOIN board_threads t ON t.id = p.thread_id WHERE t.board_id = $1)",
                "DELETE FROM board_posts WHERE thread_id IN (SELECT id FROM board_threads WHERE board_id = $1)",
                "DELETE FROM board_anons WHERE thread_id IN (SELECT id FROM board_threads WHERE board_id = $1)",
                "DELETE FROM board_threads WHERE board_id = $1",
                "DELETE FROM boards WHERE id = $1",
            ] {
                sqlx::query(sql).bind(self.board).execute(db).await.unwrap();
            }
            sqlx::query("DELETE FROM chat_videos WHERE id = ANY($1)").bind(&self.videos).execute(db).await.unwrap();
            sqlx::query("DELETE FROM chat_audio WHERE id = ANY($1)").bind(&self.voices).execute(db).await.unwrap();
            sqlx::query("DELETE FROM chat_images WHERE id = ANY($1)").bind(&self.pictures).execute(db).await.unwrap();
            let gone: Vec<Uuid> = [&self.pictures[..], &self.videos, &self.voices].concat();
            sqlx::query("DELETE FROM media_removed WHERE id = ANY($1)").bind(&gone).execute(db).await.unwrap();
            sqlx::query("DELETE FROM users WHERE id = $1").bind(self.user).execute(db).await.unwrap();
        }
    }

    #[tokio::test]
    #[ignore]
    async fn db_each_kind_of_comment_is_read_for_its_card() {
        let _cards = super::super::tests::CARDS.lock().await;
        let mut bed = Bed::new("pca").await;
        let (thread, writer) = (bed.thread, format!("writer-pca{}", std::process::id()));

        let (_, words) = bed.post(thread, "plain words", false).await;
        let card = bed.card(words).await;
        assert_eq!((card.text.as_str(), card.subject.as_str(), card.hue, card.by.clone()), ("plain words", "old laptops", 96, Poster { no: words, name: None }));
        assert_eq!((card.lead.clone(), card.pictures, card.file.clone(), card.voice_ms), (None, 0, None, None));
        let page = bed.page(words).await;
        assert!(page.contains("anonymous on “old laptops”") && page.contains(r#"content="plain words""#) && !page.contains(&writer), "{page}");
        let current = bed.file(words, Some(&format!("v={}", card.version()))).await;
        assert_eq!((current.1.as_str(), current.2.as_str()), (CURRENT_CACHE, "image/png"));
        assert_eq!(bed.file(words, None).await.1, IMAGE_CACHE);

        let (_, named) = bed.post(thread, "signed words", true).await;
        assert_eq!(bed.card(named).await.by.name.as_deref(), Some(writer.as_str()));
        assert!(bed.page(named).await.contains(&format!("{writer} on “old laptops”")));

        let (post, pictures) = bed.post(thread, "", false).await;
        let (one, two) = (bed.picture().await, bed.picture().await);
        bed.attach(post, two, 1).await;
        bed.attach(post, one, 0).await;
        let card = bed.card(pictures).await;
        assert_eq!((card.lead.as_ref().map(|l| l.id), card.pictures), (Some(one), 2));
        assert!(bed.page(pictures).await.contains("2 pictures in a thread on"));

        let poster = bed.picture().await;
        bed.film(post, poster, 0).await;
        let lead = bed.card(pictures).await.lead.unwrap();
        assert_eq!((lead.id, lead.video), (poster, Some(("secret-clip.mp4".to_owned(), 2048))));
        bed.run("UPDATE board_post_files SET position = 2 WHERE post_id = $1", post).await;
        assert_eq!(bed.card(pictures).await.lead.map(|l| l.id), Some(one));

        let (paper, pdf) = bed.post(thread, "", false).await;
        bed.run("INSERT INTO board_post_files (kind, mime, name, bytes, pages, s3_key, post_id, posted_at) VALUES ('pdf', 'application/pdf', 'notes.pdf', 2048, 3, 'boards/none', $1, now())", paper).await;
        assert_eq!(bed.card(pdf).await.file_line().as_deref(), Some("File: notes.pdf (2 KB, 3 pages)"));
        assert!(bed.page(pdf).await.contains("a file in a thread on"));

        let voice = crate::boards::fresh_id();
        bed.voices.push(voice);
        bed.run("INSERT INTO chat_audio (id, mime, bytes, duration_ms, posted_kind, posted_at) VALUES ($1, 'audio/webm', 10, 12000, 'public', now())", voice).await;
        let (spoken, said) = bed.post(thread, "", false).await;
        sqlx::query("UPDATE board_posts SET audio_id = $2 WHERE id = $1").bind(spoken).bind(voice).execute(&bed.s.db).await.unwrap();
        assert_eq!(bed.card(said).await.voice_ms, Some(12_000));
        assert!(bed.page(said).await.contains("a voice message in a thread on"));
        bed.run("INSERT INTO media_removed (id, kind) VALUES ($1, 'audio')", voice).await;
        assert_eq!(bed.card(said).await.voice_ms, None);
        bed.clear().await;
    }

    #[tokio::test]
    #[ignore]
    async fn db_a_marked_removed_or_private_picture_is_never_on_the_card() {
        let mut bed = Bed::new("pcb").await;
        let (post, no) = bed.post(bed.thread, "", false).await;
        let picture = bed.picture().await;
        bed.attach(post, picture, 0).await;
        let first = bed.card(no).await;
        assert_eq!(first.lead.as_ref().map(|l| l.id), Some(picture));
        let (film, filmed) = bed.post(bed.thread, "", false).await;
        let poster = bed.picture().await;
        let video = bed.film(film, poster, 0).await;
        assert!(bed.page(filmed).await.contains("a video in a thread on"));
        for (on, off) in [
            ("UPDATE chat_images SET nsfw = true WHERE id = $1", "UPDATE chat_images SET nsfw = false WHERE id = $1"),
            ("UPDATE chat_images SET graphic = true WHERE id = $1", "UPDATE chat_images SET graphic = false WHERE id = $1"),
            ("UPDATE chat_images SET posted_kind = NULL WHERE id = $1", "UPDATE chat_images SET posted_kind = 'public' WHERE id = $1"),
            ("INSERT INTO media_removed (id, kind) VALUES ($1, 'image')", "DELETE FROM media_removed WHERE id = $1"),
        ] {
            bed.run(on, picture).await;
            bed.run(on, poster).await;
            for (no, id) in [(no, picture), (filmed, poster)] {
                let card = bed.card(no).await;
                assert_eq!((&card.lead, card.pictures, &card.file), (&None, 0, &None), "{on}");
                assert_ne!(card.version(), first.version());
                let page = bed.page(no).await;
                assert!(page.contains("a comment in a thread on") && page.contains(&format!("/{no}.png?v=")), "{on}: {page}");
                assert!(!page.contains(&id.to_string()) && !page.contains("secret-clip"), "{on}: {page}");
                assert!(!post_svg(&PostArt { card, lead: None }).contains("secret-clip"));
            }
            bed.run(off, picture).await;
            bed.run(off, poster).await;
        }
        assert_eq!(bed.card(no).await.version(), first.version());
        bed.run("INSERT INTO media_removed (id, kind) VALUES ($1, 'video')", video).await;
        assert_eq!(bed.card(filmed).await.lead, None);
        bed.clear().await;
    }

    #[tokio::test]
    #[ignore]
    async fn db_a_hidden_or_removed_comment_gives_nothing_away() {
        let _cards = super::super::tests::CARDS.lock().await;
        let mut bed = Bed::new("pcc").await;
        let (post, no) = bed.post(bed.thread, "words to hide", true).await;
        let other = bed.thread_named(&format!("other-{}", bed.slug)).await;
        let (_, elsewhere) = bed.post(other, "words elsewhere", false).await;
        let own = bed.file(no, None).await.0;
        let thread = |page: &str| page.contains(r#"<meta property="og:title" content="old laptops — /"#) && page.contains("opening words");
        assert!(bed.page(no).await.contains("words to hide"));
        for gone in [elsewhere, i64::from(i32::MAX)] {
            let page = bed.page(gone).await;
            assert!(thread(&page) && !page.contains("words elsewhere"), "{page}");
            assert_ne!(bed.file(gone, None).await.0, own);
        }

        let (board, id) = (bed.board, bed.thread);
        for (on, off, at) in [
            ("UPDATE boards SET archived_at = now() WHERE id = $1", "UPDATE boards SET archived_at = NULL WHERE id = $1", board),
            ("UPDATE board_threads SET archived_at = now(), archive_reason = 'admin' WHERE id = $1", "UPDATE board_threads SET archived_at = NULL, archive_reason = NULL WHERE id = $1", id),
        ] {
            bed.run(on, at).await;
            let site = super::super::site_image(&bed.s, &HeaderMap::new(), None).await.headers()[header::ETAG].to_str().unwrap().to_owned();
            for no in [no, i64::from(i32::MAX)] {
                let page = bed.page(no).await;
                assert!(page.starts_with(&format!("<title>{SITE}</title>")), "{page}");
                for leak in ["words", "laptops", "writer", &bed.slug] {
                    assert!(!page.contains(leak), "{leak} leaked: {page}");
                }
                assert_eq!(bed.file(no, None).await.0, site, "{on}");
            }
            bed.run(off, at).await;
        }
        bed.run("UPDATE board_threads SET archived_at = now(), archive_reason = 'end' WHERE id = $1", id).await;
        assert!(bed.page(no).await.contains("words to hide"));

        bed.run("DELETE FROM board_posts WHERE id = $1", post).await;
        let page = bed.page(no).await;
        assert!(thread(&page) && !page.contains("words to hide"), "{page}");
        assert_ne!(bed.file(no, None).await.0, own);
        bed.clear().await;
    }
}
