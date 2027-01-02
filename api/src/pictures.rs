use std::io::Cursor;

use image::codecs::gif::GifDecoder;
use image::codecs::jpeg::JpegEncoder;
use image::codecs::png::PngDecoder;
use image::codecs::webp::WebPDecoder;
use image::imageops::FilterType;
use image::metadata::Orientation;
use image::{AnimationDecoder, DynamicImage, Frame, ImageDecoder, ImageFormat, ImageReader, ImageResult, Limits, RgbaImage};

use crate::webp;

pub(crate) const WEBP: &str = "image/webp";
pub(crate) const MAX_SIDE: u32 = 4096;
pub(crate) const MAX_FRAMES: usize = 1000;
pub(crate) const MAX_FRAME_PIXELS: u64 = 150_000_000;
pub(crate) const PERIODIC: usize = 8;
pub(crate) const SCENES: usize = 4;
pub(crate) const MAX_SAMPLES: usize = PERIODIC + SCENES;
pub(crate) const SAMPLE_SIDE: u32 = 640;
const SAMPLE_QUALITY: u8 = 80;
const SCENE_MIN: f32 = 0.08;
const SIGNATURE_SIDE: u32 = 16;
const MAX_ALLOC: u64 = 256 * 1024 * 1024;
const GIF_SLOW_MS: u32 = 20;
const GIF_DEFAULT_MS: u32 = 100;

pub(crate) const NOT_A_PICTURE: &str = "not a png, jpeg, gif or webp";
pub(crate) const HEIC: &str = "heic not supported here. send a jpeg";
pub(crate) const TOO_WIDE: &str = "picture too big. 4096px a side at most";
pub(crate) const TOO_MANY_FRAMES: &str = "that animation is too long or too big";
pub(crate) const UNREADABLE: &str = "could not read every frame of that picture";
pub(crate) const NOT_ENCODED: &str = "could not make that picture a webp";
pub(crate) const MAX_ANIMATED_SOURCE_BYTES: usize = 4 * 1024 * 1024;
pub(crate) const ANIMATION_TOO_BIG: &str = "that animation is too big. 4 mb at most";
pub(crate) const ANIMATION_STORED_TOO_BIG: &str = "that animation is too big once stored. try fewer frames or a smaller one";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Format {
    Jpeg,
    Png,
    Gif,
    WebP,
}

pub(crate) fn format_of(b: &[u8]) -> Option<Format> {
    if b.starts_with(&[0xFF, 0xD8, 0xFF]) {
        return Some(Format::Jpeg);
    }
    if b.starts_with(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]) {
        return Some(Format::Png);
    }
    if b.starts_with(b"GIF87a") || b.starts_with(b"GIF89a") {
        return Some(Format::Gif);
    }
    if b.len() >= 12 && b.starts_with(b"RIFF") && &b[8..12] == b"WEBP" {
        return Some(Format::WebP);
    }
    None
}

pub(crate) fn is_heic(b: &[u8]) -> bool {
    if b.len() < 12 || &b[4..8] != b"ftyp" {
        return false;
    }
    let size = u32::from_be_bytes([b[0], b[1], b[2], b[3]]) as usize;
    let end = b.len().min(size.max(16));
    let brands: Vec<&[u8]> = std::iter::once(&b[8..12]).chain((16..end.saturating_sub(3)).step_by(4).map(|at| &b[at..at + 4])).collect();
    let major = brands[0];
    let heic: [&[u8]; 10] = [b"heic", b"heix", b"heim", b"heis", b"hevc", b"hevx", b"hevm", b"hevs", b"mif1", b"msf1"];
    if !heic.contains(&major) {
        return false;
    }
    !((major == b"mif1" || major == b"msf1") && brands.iter().any(|brand| *brand == b"avif" || *brand == b"avis"))
}

pub(crate) fn unknown(b: &[u8]) -> &'static str {
    if is_heic(b) {
        HEIC
    } else {
        NOT_A_PICTURE
    }
}

pub(crate) fn mime_of(b: &[u8]) -> &'static str {
    match format_of(b) {
        Some(Format::Jpeg) => "image/jpeg",
        Some(Format::Png) => "image/png",
        Some(Format::Gif) => "image/gif",
        Some(Format::WebP) => WEBP,
        None => "application/octet-stream",
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Fit {
    Keep,
    Within(u32, u32),
    Square(u32),
    Cover(u32, u32),
}

fn cover_rect(w: u32, h: u32, aw: u32, ah: u32) -> (u32, u32, u32, u32) {
    let (cw, ch) = if u64::from(w) * u64::from(ah) > u64::from(h) * u64::from(aw) {
        (((u64::from(h) * u64::from(aw)) / u64::from(ah)).max(1) as u32, h)
    } else {
        (w, ((u64::from(w) * u64::from(ah)) / u64::from(aw)).max(1) as u32)
    };
    ((w - cw) / 2, (h - ch) / 2, cw, ch)
}

impl Fit {
    fn size(self, w: u32, h: u32) -> (u32, u32) {
        match self {
            Fit::Keep => (w, h),
            Fit::Within(mw, mh) => {
                let scale = (f64::from(mw) / f64::from(w)).min(f64::from(mh) / f64::from(h)).min(1.0);
                (((f64::from(w) * scale).round() as u32).max(1), ((f64::from(h) * scale).round() as u32).max(1))
            }
            Fit::Square(side) => (side, side),
            Fit::Cover(aw, ah) => {
                let (_, _, cw, ch) = cover_rect(w, h, aw, ah);
                Fit::Within(aw, ah).size(cw, ch)
            }
        }
    }

    fn keeps(self, w: u32, h: u32) -> bool {
        self.size(w, h) == (w, h) && !matches!(self, Fit::Square(_) | Fit::Cover(..))
    }

    fn apply(self, img: &DynamicImage, filter: FilterType) -> DynamicImage {
        let (w, h) = (img.width(), img.height());
        match self {
            Fit::Square(side) => {
                let s = w.min(h);
                img.crop_imm((w - s) / 2, (h - s) / 2, s, s).resize_exact(side, side, filter)
            }
            Fit::Cover(aw, ah) => {
                let (x, y, cw, ch) = cover_rect(w, h, aw, ah);
                let (tw, th) = self.size(w, h);
                img.crop_imm(x, y, cw, ch).resize_exact(tw, th, filter)
            }
            _ => {
                let (tw, th) = self.size(w, h);
                if (tw, th) == (w, h) {
                    img.clone()
                } else {
                    img.resize_exact(tw, th, filter)
                }
            }
        }
    }
}

#[derive(Debug)]
pub(crate) struct Stored {
    pub(crate) bytes: Vec<u8>,
    pub(crate) animated: bool,
}

pub(crate) async fn store_animation(body: axum::body::Bytes, fit: Fit, max_stored: usize) -> Result<Vec<u8>, crate::ApiError> {
    use axum::http::StatusCode;
    if body.len() > MAX_ANIMATED_SOURCE_BYTES {
        return Err(crate::ApiError::new(StatusCode::PAYLOAD_TOO_LARGE, ANIMATION_TOO_BIG));
    }
    let stored = crate::encoding::run(body, move |body| to_webp(body, fit)).await?.map_err(|why| crate::ApiError::new(StatusCode::BAD_REQUEST, why))?.bytes;
    if stored.len() > max_stored {
        return Err(crate::ApiError::new(StatusCode::PAYLOAD_TOO_LARGE, ANIMATION_STORED_TOO_BIG));
    }
    Ok(stored)
}

pub(crate) fn to_webp(bytes: &[u8], fit: Fit) -> Result<Stored, &'static str> {
    let format = format_of(bytes).ok_or_else(|| unknown(bytes))?;
    if format == Format::WebP && is_cut_webp(bytes) {
        return Err(NOT_A_PICTURE);
    }
    if crate::moderate::is_animated(bytes) {
        let (w, h) = animation_size(bytes, format)?;
        if format == Format::WebP && fit.keeps(w, h) {
            return Ok(Stored { bytes: bare_webp(bytes), animated: true });
        }
        return Ok(Stored { bytes: animate(bytes, format, fit)?, animated: true });
    }
    let img = decode_still(bytes, format)?;
    if is_turned_webp(bytes) {
        return Ok(Stored { bytes: encode_upright(&fit.apply(&img, FilterType::Lanczos3), bytes, webp::QUALITY)?, animated: false });
    }
    if format == Format::WebP && fit.keeps(img.width(), img.height()) {
        return Ok(Stored { bytes: bare_webp(bytes), animated: false });
    }
    Ok(Stored { bytes: encode_still(&fit.apply(&img, FilterType::Lanczos3))?, animated: false })
}

const WEBP_DRAWN: [&[u8; 4]; 7] = [b"VP8X", b"ICCP", b"ANIM", b"ANMF", b"ALPH", b"VP8 ", b"VP8L"];
const WEBP_PICTURE: [&[u8; 4]; 3] = [b"ANMF", b"VP8 ", b"VP8L"];
const WEBP_MOST_OVERSTATED: usize = 8;
const WEBP_EXIF_FLAG: u8 = 0x08;
const WEBP_XMP_FLAG: u8 = 0x04;
const WEBP_ICC_FLAG: u8 = 0x20;
const EXIF_START: &[u8] = b"Exif\0\0";

fn webp_turn(bytes: &[u8]) -> Orientation {
    WebPDecoder::new(Cursor::new(bytes))
        .ok()
        .and_then(|mut d| d.exif_metadata().ok().flatten())
        .and_then(|note| Orientation::from_exif_chunk(note.strip_prefix(EXIF_START).unwrap_or(&note)))
        .unwrap_or(Orientation::NoTransforms)
}

pub(crate) fn is_turned_webp(bytes: &[u8]) -> bool {
    webp_turn(bytes) != Orientation::NoTransforms
}

pub(crate) fn encode_upright(img: &DynamicImage, sent: &[u8], quality: f32) -> Result<Vec<u8>, &'static str> {
    let drawn = encode_still_at(img, quality)?;
    let profile = WebPDecoder::new(Cursor::new(sent)).ok().and_then(|mut d| d.icc_profile().ok().flatten());
    Ok(match profile {
        Some(profile) => with_profile(&drawn, &profile, img.width(), img.height()),
        None => drawn,
    })
}

fn profile_of(bytes: &[u8], format: Format) -> Option<Vec<u8>> {
    let mut decoder = ImageReader::with_format(Cursor::new(bytes), image_format(format)).into_decoder().ok()?;
    decoder.icc_profile().ok().flatten().filter(|profile| profile.get(16..20) == Some(b"RGB "))
}

pub(crate) fn in_colours_of(webp: Vec<u8>, sent: &[u8], format: Format, w: u32, h: u32) -> Vec<u8> {
    match profile_of(sent, format) {
        Some(profile) => with_profile(&webp, &profile, w, h),
        None => webp,
    }
}

pub(crate) fn shrunk(img: DynamicImage, w: u32, h: u32) -> DynamicImage {
    if !img.color().has_alpha() {
        return img.resize_exact(w, h, FilterType::CatmullRom);
    }
    let mut whole = img.into_rgba8();
    for p in whole.pixels_mut() {
        let seen = u32::from(p.0[3]);
        for c in &mut p.0[..3] {
            *c = ((u32::from(*c) * seen + 127) / 255) as u8;
        }
    }
    let mut small = DynamicImage::ImageRgba8(whole).resize_exact(w, h, FilterType::CatmullRom).into_rgba8();
    for p in small.pixels_mut() {
        let seen = u32::from(p.0[3]);
        for c in &mut p.0[..3] {
            *c = if seen == 0 { 0 } else { ((u32::from(*c) * 255 + seen / 2) / seen).min(255) as u8 };
        }
    }
    DynamicImage::ImageRgba8(small)
}

pub(crate) fn with_profile(webp: &[u8], profile: &[u8], w: u32, h: u32) -> Vec<u8> {
    let mut head = [0u8; 10];
    head[4..7].copy_from_slice(&(w - 1).to_le_bytes()[..3]);
    head[7..].copy_from_slice(&(h - 1).to_le_bytes()[..3]);
    let mut rest = 12;
    if webp[12..].starts_with(b"VP8X") {
        head.copy_from_slice(&webp[20..30]);
        rest = 30;
    }
    head[0] |= WEBP_ICC_FLAG;
    let mut out = b"RIFF\0\0\0\0WEBPVP8X\x0a\0\0\0".to_vec();
    out.extend_from_slice(&head);
    out.extend_from_slice(b"ICCP");
    out.extend_from_slice(&(profile.len() as u32).to_le_bytes());
    out.extend_from_slice(profile);
    if profile.len() % 2 == 1 {
        out.push(0);
    }
    out.extend_from_slice(&webp[rest..]);
    let size = (out.len() - 8) as u32;
    out[4..8].copy_from_slice(&size.to_le_bytes());
    out
}

pub(crate) fn is_cut_webp(bytes: &[u8]) -> bool {
    let size = |at: usize| u32::from_le_bytes([bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]]) as usize;
    let mut at = 12;
    let mut end = 12;
    let mut pictured = false;
    while at + 8 <= bytes.len() {
        let len = size(at + 4);
        end = (at + 8).saturating_add(len);
        if end > bytes.len() && WEBP_DRAWN.iter().any(|kind| bytes[at..at + 4] == kind[..]) {
            return true;
        }
        pictured |= WEBP_PICTURE.iter().any(|kind| bytes[at..at + 4] == kind[..]);
        at = end.saturating_add(len % 2);
    }
    if bytes.len() < 12 {
        return true;
    }
    let short = size(4).saturating_add(8).saturating_sub(bytes.len());
    let ends_whole = end == bytes.len() || at == bytes.len();
    short > 0 && !(pictured && ends_whole && short <= WEBP_MOST_OVERSTATED)
}

pub(crate) fn bare_webp(bytes: &[u8]) -> Vec<u8> {
    let turned = webp_turn(bytes);
    let mut out = bytes[..12.min(bytes.len())].to_vec();
    let mut flags = None;
    let mut at = 12;
    while at + 8 <= bytes.len() {
        let len = u32::from_le_bytes([bytes[at + 4], bytes[at + 5], bytes[at + 6], bytes[at + 7]]) as usize;
        let end = (at + 8).saturating_add(len).min(bytes.len());
        if WEBP_DRAWN.iter().any(|kind| bytes[at..at + 4] == kind[..]) {
            if &bytes[at..at + 4] == b"VP8X" && end > at + 8 {
                flags = Some(out.len() + 8);
            }
            out.extend_from_slice(&bytes[at..end]);
            if len % 2 == 1 {
                out.push(0);
            }
        }
        at = end + len % 2;
    }
    if let Some(flags) = flags {
        out[flags] &= !(WEBP_EXIF_FLAG | WEBP_XMP_FLAG);
        if turned != Orientation::NoTransforms {
            out[flags] |= WEBP_EXIF_FLAG;
            out.extend_from_slice(b"EXIF\x1a\0\0\0II*\0\x08\0\0\0\x01\0\x12\x01\x03\0\x01\0\0\0");
            out.extend_from_slice(&[turned.to_exif(), 0, 0, 0, 0, 0, 0, 0]);
        }
    }
    if out.len() >= 12 {
        let size = (out.len() - 8) as u32;
        out[4..8].copy_from_slice(&size.to_le_bytes());
    }
    out
}

fn limits() -> Limits {
    let mut limits = Limits::default();
    limits.max_image_width = Some(MAX_SIDE);
    limits.max_image_height = Some(MAX_SIDE);
    limits.max_alloc = Some(MAX_ALLOC);
    limits
}

fn image_format(format: Format) -> ImageFormat {
    match format {
        Format::Jpeg => ImageFormat::Jpeg,
        Format::Png => ImageFormat::Png,
        Format::Gif => ImageFormat::Gif,
        Format::WebP => ImageFormat::WebP,
    }
}

fn refused(err: image::ImageError) -> &'static str {
    match err {
        image::ImageError::Limits(_) => TOO_WIDE,
        _ => NOT_A_PICTURE,
    }
}

pub(crate) fn dimensions(bytes: &[u8]) -> Option<(u32, u32)> {
    ImageReader::new(Cursor::new(bytes)).with_guessed_format().ok()?.into_dimensions().ok()
}

pub(crate) fn upright_size(bytes: &[u8]) -> Option<(u32, u32)> {
    let mut decoder = ImageReader::new(Cursor::new(bytes)).with_guessed_format().ok()?.into_decoder().ok()?;
    let turned = is_turned_webp(bytes) || decoder.orientation().is_ok_and(|turn| turn != Orientation::NoTransforms);
    (!turned).then(|| decoder.dimensions())
}

pub(crate) fn decode_still(bytes: &[u8], format: Format) -> Result<DynamicImage, &'static str> {
    let mut reader = ImageReader::with_format(Cursor::new(bytes), image_format(format));
    reader.limits(limits());
    let mut decoder = reader.into_decoder().map_err(refused)?;
    let orientation = if format == Format::WebP { webp_turn(bytes) } else { decoder.orientation().unwrap_or(Orientation::NoTransforms) };
    let mut img = DynamicImage::from_decoder(decoder).map_err(refused)?;
    img.apply_orientation(orientation);
    if img.width() == 0 || img.height() == 0 {
        return Err(NOT_A_PICTURE);
    }
    Ok(img)
}

pub(crate) fn encode_still(img: &DynamicImage) -> Result<Vec<u8>, &'static str> {
    encode_still_at(img, webp::QUALITY)
}

pub(crate) fn encode_still_at(img: &DynamicImage, quality: f32) -> Result<Vec<u8>, &'static str> {
    let (w, h) = (img.width(), img.height());
    let see_through = img.color().has_alpha() && img.to_rgba8().pixels().any(|p| p.0[3] < 255);
    let out = if see_through {
        webp::still_rgba(img.to_rgba8().as_raw(), w, h, quality)
    } else {
        webp::still_rgb(img.to_rgb8().as_raw(), w, h, quality)
    };
    out.ok_or(NOT_ENCODED)
}

type Frames<'a> = Box<dyn Iterator<Item = ImageResult<Frame>> + 'a>;

fn frames_of(bytes: &[u8], format: Format) -> Result<(u32, u32, Frames<'_>), &'static str> {
    let fits = |(w, h): (u32, u32)| w > 0 && h > 0 && w <= MAX_SIDE && h <= MAX_SIDE;
    match format {
        Format::Gif => {
            let mut d = GifDecoder::new(Cursor::new(bytes)).map_err(|_| UNREADABLE)?;
            d.set_limits(limits()).map_err(|_| TOO_MANY_FRAMES)?;
            let size = d.dimensions();
            if !fits(size) {
                return Err(TOO_MANY_FRAMES);
            }
            Ok((size.0, size.1, Box::new(d.into_frames())))
        }
        Format::Png => {
            let mut d = PngDecoder::new(Cursor::new(bytes)).map_err(|_| UNREADABLE)?;
            d.set_limits(limits()).map_err(|_| TOO_MANY_FRAMES)?;
            let size = d.dimensions();
            if !fits(size) {
                return Err(TOO_MANY_FRAMES);
            }
            Ok((size.0, size.1, Box::new(d.apng().map_err(|_| UNREADABLE)?.into_frames())))
        }
        Format::WebP => {
            let mut d = WebPDecoder::new(Cursor::new(bytes)).map_err(|_| UNREADABLE)?;
            d.set_limits(limits()).map_err(|_| TOO_MANY_FRAMES)?;
            let size = d.dimensions();
            if !fits(size) {
                return Err(TOO_MANY_FRAMES);
            }
            Ok((size.0, size.1, Box::new(d.into_frames())))
        }
        Format::Jpeg => Err(UNREADABLE),
    }
}

fn animation_size(bytes: &[u8], format: Format) -> Result<(u32, u32), &'static str> {
    frames_of(bytes, format).map(|(w, h, _)| (w, h))
}

struct Budget {
    frames: usize,
    pixels: u64,
    per_frame: u64,
}

impl Budget {
    fn new(w: u32, h: u32) -> Budget {
        Budget { frames: 0, pixels: 0, per_frame: u64::from(w) * u64::from(h) }
    }

    fn take(&mut self) -> Result<(), &'static str> {
        self.frames += 1;
        self.pixels += self.per_frame;
        if self.frames > MAX_FRAMES || self.pixels > MAX_FRAME_PIXELS {
            return Err(TOO_MANY_FRAMES);
        }
        Ok(())
    }
}

fn delay_ms(frame: &Frame, format: Format) -> u32 {
    let (n, d) = frame.delay().numer_denom_ms();
    let ms = if d == 0 { 0 } else { n / d };
    if format == Format::Gif && ms < GIF_SLOW_MS {
        GIF_DEFAULT_MS
    } else {
        ms.max(1)
    }
}

fn animate(bytes: &[u8], format: Format, fit: Fit) -> Result<Vec<u8>, &'static str> {
    let (w, h, frames) = frames_of(bytes, format)?;
    let (tw, th) = fit.size(w, h);
    let mut enc = webp::Animation::new(tw, th, webp::ANIMATION_QUALITY).ok_or(NOT_ENCODED)?;
    let mut budget = Budget::new(w, h);
    let mut at: i64 = 0;
    for frame in frames {
        let frame = frame.map_err(|_| UNREADABLE)?;
        budget.take()?;
        let delay = delay_ms(&frame, format);
        let drawn = if (tw, th) == (w, h) {
            frame.into_buffer()
        } else {
            fit.apply(&DynamicImage::ImageRgba8(frame.into_buffer()), FilterType::Triangle).to_rgba8()
        };
        if at > i64::from(i32::MAX) || !enc.add(drawn.as_raw(), at as i32) {
            return Err(NOT_ENCODED);
        }
        at += i64::from(delay);
    }
    if budget.frames == 0 || at > i64::from(i32::MAX) {
        return Err(UNREADABLE);
    }
    enc.finish(at as i32).ok_or(NOT_ENCODED)
}

pub(crate) fn first_frame(bytes: &[u8]) -> Result<DynamicImage, &'static str> {
    let (_, _, mut frames) = frames_of(bytes, format_of(bytes).ok_or(NOT_A_PICTURE)?)?;
    let first = frames.next().ok_or(UNREADABLE)?.map_err(|_| UNREADABLE)?;
    Ok(DynamicImage::ImageRgba8(first.into_buffer()))
}

pub(crate) fn sample_animation(bytes: &[u8]) -> Result<Vec<Vec<u8>>, &'static str> {
    let format = format_of(bytes).ok_or(NOT_A_PICTURE)?;
    let (w, h, frames) = frames_of(bytes, format)?;
    let mut budget = Budget::new(w, h);
    let mut diffs = Vec::new();
    let mut prev: Option<Vec<u8>> = None;
    for frame in frames {
        let frame = frame.map_err(|_| UNREADABLE)?;
        budget.take()?;
        let sig = signature(frame.buffer());
        diffs.push(prev.as_deref().map_or(0.0, |p| distance(p, &sig)));
        prev = Some(sig);
    }
    if diffs.is_empty() {
        return Err(UNREADABLE);
    }
    let chosen = pick(&diffs);
    let (_, _, frames) = frames_of(bytes, format)?;
    let mut out = Vec::with_capacity(chosen.len());
    for (i, frame) in frames.enumerate() {
        if out.len() == chosen.len() {
            break;
        }
        let frame = frame.map_err(|_| UNREADABLE)?;
        if chosen.binary_search(&i).is_ok() {
            out.push(sample_jpeg(frame.buffer())?);
        }
    }
    if out.len() != chosen.len() {
        return Err(UNREADABLE);
    }
    Ok(out)
}

pub(crate) fn pick(diffs: &[f32]) -> Vec<usize> {
    let n = diffs.len();
    if n <= MAX_SAMPLES {
        return (0..n).collect();
    }
    let mut chosen: Vec<usize> = (0..PERIODIC).map(|i| i * (n - 1) / (PERIODIC - 1)).collect();
    let mut scenes: Vec<usize> = (1..n).filter(|i| diffs[*i] >= SCENE_MIN).collect();
    scenes.sort_by(|a, b| diffs[*b].total_cmp(&diffs[*a]).then(a.cmp(b)));
    for i in scenes {
        if chosen.len() >= MAX_SAMPLES {
            break;
        }
        if !chosen.contains(&i) {
            chosen.push(i);
        }
    }
    chosen.sort_unstable();
    chosen.dedup();
    chosen
}

fn signature(frame: &RgbaImage) -> Vec<u8> {
    image::imageops::thumbnail(frame, SIGNATURE_SIDE, SIGNATURE_SIDE)
        .pixels()
        .map(|p| {
            let [r, g, b, a] = p.0;
            ((u32::from(r) * 299 + u32::from(g) * 587 + u32::from(b) * 114) / 1000 * u32::from(a) / 255) as u8
        })
        .collect()
}

fn distance(a: &[u8], b: &[u8]) -> f32 {
    if a.len() != b.len() || a.is_empty() {
        return 1.0;
    }
    let total: u32 = a.iter().zip(b).map(|(x, y)| u32::from(x.abs_diff(*y))).sum();
    total as f32 / (a.len() as f32 * 255.0)
}

pub(crate) fn sample_jpeg(frame: &RgbaImage) -> Result<Vec<u8>, &'static str> {
    let img = DynamicImage::ImageRgba8(frame.clone());
    let img = Fit::Within(SAMPLE_SIDE, SAMPLE_SIDE).apply(&img, FilterType::Triangle);
    let mut out = Vec::new();
    JpegEncoder::new_with_quality(&mut out, SAMPLE_QUALITY).encode_image(&img.to_rgb8()).map_err(|_| UNREADABLE)?;
    Ok(out)
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use image::codecs::gif::{GifEncoder, Repeat};
    use image::{Delay, Rgba};
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;
    use std::time::Duration;

    use axum::body::Bytes;

    pub(crate) fn gif(frames: &[[u8; 3]], w: u32, h: u32) -> Vec<u8> {
        let mut out = Vec::new();
        {
            let mut enc = GifEncoder::new(&mut out);
            enc.set_repeat(Repeat::Infinite).unwrap();
            for c in frames {
                let buf = RgbaImage::from_pixel(w, h, Rgba([c[0], c[1], c[2], 255]));
                enc.encode_frame(Frame::from_parts(buf, 0, 0, Delay::from_numer_denom_ms(70, 1))).unwrap();
            }
        }
        out
    }

    fn png_part(kind: &[u8; 4], body: &[u8]) -> Vec<u8> {
        let mut sum = flate2::Crc::new();
        sum.update(kind);
        sum.update(body);
        [&(body.len() as u32).to_be_bytes()[..], kind, body, &sum.sum().to_be_bytes()].concat()
    }

    fn apng(frames: &[[u8; 3]], w: u32, h: u32) -> Vec<u8> {
        let mut out = Vec::new();
        let mut seq = 0u32;
        for (i, c) in frames.iter().enumerate() {
            let mut one = Vec::new();
            DynamicImage::ImageRgb8(image::RgbImage::from_pixel(w, h, image::Rgb(*c))).write_to(&mut Cursor::new(&mut one), ImageFormat::Png).unwrap();
            if i == 0 {
                out.extend_from_slice(&one[..33]);
                out.extend(png_part(b"acTL", &[&(frames.len() as u32).to_be_bytes()[..], &[0; 4]].concat()));
            }
            let size = [&seq.to_be_bytes()[..], &w.to_be_bytes(), &h.to_be_bytes(), &[0; 8], &[0, 7, 0, 100, 0, 0]].concat();
            out.extend(png_part(b"fcTL", &size));
            seq += 1;
            let mut at = 33;
            while at < one.len() {
                let len = u32::from_be_bytes(one[at..at + 4].try_into().unwrap()) as usize;
                let body = &one[at + 8..at + 8 + len];
                if &one[at + 4..at + 8] == b"IDAT" && i == 0 {
                    out.extend(png_part(b"IDAT", body));
                } else if &one[at + 4..at + 8] == b"IDAT" {
                    out.extend(png_part(b"fdAT", &[&seq.to_be_bytes()[..], body].concat()));
                    seq += 1;
                }
                at += 12 + len;
            }
        }
        out.extend(png_part(b"IEND", b""));
        out
    }

    fn chunk(kind: &[u8; 4], body: &[u8]) -> Vec<u8> {
        let mut out = kind.to_vec();
        out.extend_from_slice(&(body.len() as u32).to_le_bytes());
        out.extend_from_slice(body);
        if body.len() % 2 == 1 {
            out.push(0);
        }
        out
    }

    pub(crate) fn noted_webp(orientation: u8, w: u32, h: u32) -> Vec<u8> {
        noted_webp_with(b"", orientation, w, h)
    }

    fn noted_webp_with(start: &[u8], orientation: u8, w: u32, h: u32) -> Vec<u8> {
        let img = DynamicImage::ImageRgb8(image::RgbImage::from_fn(w, h, |x, y| image::Rgb([(x * 240 / w) as u8, (y * 240 / h) as u8, 90])));
        let plain = encode_still(&img).unwrap();
        let at = plain.windows(4).position(|c| c == b"VP8 ").unwrap();
        let len = u32::from_le_bytes(plain[at + 4..at + 8].try_into().unwrap()) as usize;
        let mut exif = start.to_vec();
        exif.extend_from_slice(b"II*\0\x08\0\0\0\x01\0\x12\x01\x03\0\x01\0\0\0");
        exif.extend_from_slice(&[orientation, 0, 0, 0, 0, 0, 0, 0]);
        exif.extend_from_slice(b"SECRET-PLACE");
        let mut size = vec![WEBP_EXIF_FLAG | WEBP_XMP_FLAG, 0, 0, 0];
        size.extend_from_slice(&(w - 1).to_le_bytes()[..3]);
        size.extend_from_slice(&(h - 1).to_le_bytes()[..3]);
        let mut out = b"RIFF\0\0\0\0WEBP".to_vec();
        out.extend(chunk(b"VP8X", &size));
        out.extend(chunk(b"VP8 ", &plain[at + 8..at + 8 + len]));
        out.extend(chunk(b"EXIF", &exif));
        out.extend(chunk(b"XMP ", b"<x>SECRET-PLACE</x>"));
        out.extend(chunk(b"NOTE", b"SECRET-PLACE"));
        let riff = (out.len() - 8) as u32;
        out[4..8].copy_from_slice(&riff.to_le_bytes());
        out
    }

    #[test]
    fn a_kept_webp_loses_its_notes_and_looks_the_same() {
        let secret = |b: &[u8]| b.windows(12).any(|w| w == b"SECRET-PLACE");
        for orientation in 1..=8 {
            let sent = noted_webp(orientation, 8, 6);
            assert!(secret(&sent));
            let kept = to_webp(&sent, Fit::Keep).unwrap().bytes;
            assert!(!secret(&kept), "orientation {orientation}");
            let (was, now) = (decode_still(&sent, Format::WebP).unwrap(), decode_still(&kept, Format::WebP).unwrap());
            assert_eq!((was.width(), was.height()), if orientation < 5 { (8, 6) } else { (6, 8) });
            assert!(if orientation == 1 { was == now } else { close(&was.to_rgb8(), &now.to_rgb8()) }, "orientation {orientation}");
            assert_eq!(u32::from_le_bytes(kept[4..8].try_into().unwrap()) as usize, kept.len() - 8);
            assert_eq!(bare_webp(&kept), kept);
        }
        let plain = encode_still(&DynamicImage::ImageRgb8(image::RgbImage::new(5, 5))).unwrap();
        assert_eq!(bare_webp(&plain), plain);
        let moving = to_webp(&gif(&[[255, 0, 0], [0, 0, 255]], 8, 8), Fit::Keep).unwrap().bytes;
        assert_eq!(bare_webp(&moving), moving);
        let mut noted = moving.clone();
        noted.extend(chunk(b"XMP ", b"SECRET-PLACE"));
        assert_eq!(to_webp(&noted, Fit::Keep).unwrap().bytes, moving);
    }

    fn bare_pixels(b: &[u8]) -> image::RgbImage {
        image::load_from_memory_with_format(b, ImageFormat::WebP).unwrap().to_rgb8()
    }

    fn close(a: &image::RgbImage, b: &image::RgbImage) -> bool {
        a.dimensions() == b.dimensions() && a.pixels().zip(b.pixels()).all(|(a, b)| a.0.iter().zip(b.0).all(|(a, b)| a.abs_diff(b) < 40))
    }

    #[test]
    fn a_turned_webp_is_stored_upright_without_a_note() {
        for start in [&b""[..], &b"Exif\0\0"[..]] {
            for orientation in 2..=8 {
                let sent = noted_webp_with(start, orientation, 80, 40);
                let mut upright = DynamicImage::ImageRgb8(bare_pixels(&sent));
                upright.apply_orientation(Orientation::from_exif(orientation).unwrap());
                let kept = to_webp(&sent, Fit::Keep).unwrap().bytes;
                assert_eq!(dimensions(&kept), Some(if orientation < 5 { (80, 40) } else { (40, 80) }), "orientation {orientation}");
                assert!(!kept.windows(4).any(|c| c == b"EXIF"), "orientation {orientation}");
                assert!(close(&bare_pixels(&kept), &upright.to_rgb8()), "orientation {orientation}");
            }
        }
    }

    #[test]
    fn a_turned_webp_keeps_its_colour_profile() {
        let sent = with_profile(&noted_webp(6, 80, 40), b"PROFILE", 80, 40);
        let kept = to_webp(&sent, Fit::Keep).unwrap().bytes;
        let mut read = WebPDecoder::new(Cursor::new(&kept[..])).unwrap();
        assert_eq!(read.icc_profile().unwrap().as_deref(), Some(&b"PROFILE"[..]));
        assert_eq!(read.dimensions(), (40, 80));
        assert_eq!(u32::from_le_bytes(kept[4..8].try_into().unwrap()) as usize, kept.len() - 8);
        assert_eq!(to_webp(&kept, Fit::Keep).unwrap().bytes, kept);
        let see_through = encode_still(&DynamicImage::ImageRgba8(RgbaImage::from_fn(80, 40, |x, _| Rgba([200, 90, 30, (x * 3) as u8])))).unwrap();
        let profiled = with_profile(&see_through, b"PROFILE", 80, 40);
        assert_eq!(decode_still(&profiled, Format::WebP).unwrap(), decode_still(&see_through, Format::WebP).unwrap());
    }

    fn told(b: &[u8], size: usize) -> Vec<u8> {
        let mut out = b.to_vec();
        out[4..8].copy_from_slice(&(size as u32).to_le_bytes());
        out
    }

    #[test]
    fn a_webp_cut_short_is_refused() {
        let moving = to_webp(&gif(&colours(4), 40, 30), Fit::Keep).unwrap().bytes;
        let still = encode_still(&DynamicImage::ImageRgb8(image::RgbImage::from_fn(40, 30, |x, y| image::Rgb([(x * 6) as u8, (y * 8) as u8, 90])))).unwrap();
        for whole in [&moving, &still] {
            for len in [whole.len() - 3, whole.len() * 6 / 10].into_iter().chain(12..whole.len()) {
                let cut = &whole[..len];
                for fit in [Fit::Keep, Fit::Within(640, 240), Fit::Square(16)] {
                    assert_eq!(to_webp(cut, fit).err(), Some(NOT_A_PICTURE), "{len} of {} bytes, {fit:?}", whole.len());
                }
            }
            let cut = &whole[..whole.len() - 3];
            assert_eq!(to_webp(&told(cut, cut.len() - 8), Fit::Keep).err(), Some(NOT_A_PICTURE));
        }
    }

    #[test]
    fn a_whole_webp_whose_header_says_a_little_too_much_is_kept_with_the_right_length() {
        let moving = to_webp(&gif(&colours(4), 40, 30), Fit::Keep).unwrap().bytes;
        let still = encode_still(&DynamicImage::ImageRgb8(image::RgbImage::from_fn(40, 30, |x, y| image::Rgb([(x * 6) as u8, (y * 8) as u8, 90])))).unwrap();
        for whole in [&moving, &still] {
            for over in [1, 8] {
                let mut sent = whole.clone();
                sent[4..8].copy_from_slice(&((whole.len() - 8 + over) as u32).to_le_bytes());
                assert_eq!(&to_webp(&sent, Fit::Keep).unwrap().bytes, whole, "{over} too many");
                for fit in [Fit::Within(20, 20), Fit::Square(16)] {
                    assert_eq!(to_webp(&sent, fit).unwrap().bytes, to_webp(whole, fit).unwrap().bytes, "{over} too many, {fit:?}");
                }
            }
        }
    }

    #[test]
    fn a_header_that_says_too_much_never_hides_a_cut() {
        let picture = chunk(b"VP8 ", &[7; 30]);
        let odd = chunk(b"VP8L", &[7; 31]);
        let head = chunk(b"VP8X", &[2, 0, 0, 0, 9, 0, 0, 9, 0, 0]);
        let frame = chunk(b"ANMF", &[&[0; 16][..], &picture].concat());
        let odd_frame = chunk(b"ANMF", &[0; 47]);
        let exif = chunk(b"EXIF", &[1; 26]);
        let file = |parts: &[&[u8]]| [&b"RIFF\0\0\0\0WEBP"[..], &parts.concat()].concat();
        let says = |bytes: &[u8], over: usize| is_cut_webp(&told(bytes, bytes.len() - 8 + over));
        for whole in [file(&[&picture]), file(&[&odd]), file(&[&head, &frame, &frame]), file(&[&head, &odd_frame]), file(&[&head, &picture, &exif])] {
            for over in 0..=8 {
                assert!(!says(&whole, over), "{over} too many");
            }
            assert!(says(&whole, 9));
            assert!(says(&whole, u32::MAX as usize - whole.len()));
            let padded = whole[whole.len() - 1] == 0;
            for over in [0, 1, 8] {
                for len in 12..whole.len() {
                    let only_the_pad = padded && len == whole.len() - 1 && over < 8;
                    assert_eq!(is_cut_webp(&told(&whole[..len], whole.len() - 8 + over)), !only_the_pad, "{len} of {}, {over} too many", whole.len());
                }
            }
            for left in 1..8 {
                assert!(says(&[&whole[..], &b"ANMF\x18\0\0"[..left]].concat(), 1), "{left} bytes of the next part");
            }
        }
        for unpictured in [file(&[]), file(&[&head]), file(&[&head, &chunk(b"ALPH", &[7; 10])]), file(&[&exif])] {
            assert!(says(&unpictured, 1));
        }
    }

    #[test]
    fn a_whole_webp_with_bytes_after_it_is_kept_without_them() {
        let moving = to_webp(&gif(&colours(4), 40, 30), Fit::Keep).unwrap().bytes;
        let still = encode_still(&DynamicImage::new_rgb8(40, 30)).unwrap();
        for whole in [&moving, &still] {
            for extra in [&b"\n"[..], &[0; 7], &[0; 8], &[0; 100], &[0xff; 9], b"<!-- a page after the picture -->", &moving, &moving[..moving.len() - 3]] {
                assert_eq!(&to_webp(&[whole, extra].concat(), Fit::Keep).unwrap().bytes, whole, "{} bytes after it", extra.len());
            }
        }
        let odd = [&moving[..], b"XMP \x05\0\0\0hello"].concat();
        assert_eq!(to_webp(&told(&odd, odd.len() - 8), Fit::Keep).unwrap().bytes, moving);
    }

    #[test]
    fn a_gif_or_png_cut_short_never_stores_a_broken_picture() {
        let moving = gif(&colours(4), 40, 30);
        for whole in [moving.clone(), apng(&colours(4), 40, 30)] {
            let all = frames_in_webp(&to_webp(&whole, Fit::Keep).unwrap().bytes).len();
            assert_eq!(all, 4);
            let mut refused = 0;
            for len in 8..whole.len() {
                match to_webp(&whole[..len], Fit::Keep) {
                    Ok(kept) => assert!(kept.bytes.len() > 12 && image::load_from_memory(&kept.bytes).is_ok(), "{len}"),
                    Err(_) => refused += 1,
                }
            }
            assert!(refused > whole.len() / 2, "{refused} of {}", whole.len());
            assert_eq!(frames_in_webp(&to_webp(&[&whole[..], b"after the end"].concat(), Fit::Keep).unwrap().bytes).len(), 4);
        }
    }

    pub(crate) fn frames_in_webp(b: &[u8]) -> Vec<u32> {
        let mut at = 12;
        let mut out = Vec::new();
        while at + 8 <= b.len() {
            let len = u32::from_le_bytes([b[at + 4], b[at + 5], b[at + 6], b[at + 7]]) as usize;
            if &b[at..at + 4] == b"ANMF" {
                let d = &b[at + 8 + 12..at + 8 + 15];
                out.push(u32::from(d[0]) | (u32::from(d[1]) << 8) | (u32::from(d[2]) << 16));
            }
            at += 8 + len + (len & 1);
        }
        out
    }

    fn colours(n: usize) -> Vec<[u8; 3]> {
        (0..n).map(|i| [(i * 37 % 256) as u8, (i * 91 % 256) as u8, (i * 53 % 256) as u8]).collect()
    }

    #[test]
    fn a_gif_becomes_an_animated_webp_with_every_frame_and_its_timing() {
        let stored = to_webp(&gif(&colours(5), 40, 30), Fit::Keep).unwrap();
        assert!(stored.animated);
        assert_eq!(format_of(&stored.bytes), Some(Format::WebP));
        assert!(crate::moderate::is_animated(&stored.bytes));
        assert_eq!(frames_in_webp(&stored.bytes), vec![70; 5]);
        let back = WebPDecoder::new(Cursor::new(&stored.bytes)).unwrap().into_frames().count();
        assert_eq!(back, 5);
    }

    #[test]
    fn a_cover_crops_to_the_shape_and_never_grows() {
        let wide = to_webp(&gif(&colours(3), 800, 400), Fit::Cover(1280, 320)).unwrap();
        assert!(wide.animated);
        assert_eq!(frames_in_webp(&wide.bytes).len(), 3);
        assert_eq!({ let i = image::load_from_memory(&wide.bytes).unwrap(); (i.width(), i.height()) }, (800, 200));
        let tall = to_webp(&gif(&colours(2), 3000, 3000), Fit::Cover(1280, 320)).unwrap();
        assert_eq!({ let i = image::load_from_memory(&tall.bytes).unwrap(); (i.width(), i.height()) }, (1280, 320));
    }

    #[tokio::test]
    async fn a_stored_animation_keeps_to_its_caps() {
        let small = store_animation(gif(&colours(4), 200, 200).into(), Fit::Square(96), 512 * 1024).await.unwrap();
        assert_eq!(frames_in_webp(&small).len(), 4);
        assert_eq!(store_animation(gif(&colours(4), 200, 200).into(), Fit::Square(96), 10).await.unwrap_err().0, axum::http::StatusCode::PAYLOAD_TOO_LARGE);
        assert_eq!(store_animation(vec![0u8; MAX_ANIMATED_SOURCE_BYTES + 1].into(), Fit::Square(96), usize::MAX).await.unwrap_err().0, axum::http::StatusCode::PAYLOAD_TOO_LARGE);
    }

    #[test]
    fn a_fit_shrinks_every_frame_and_a_square_crops() {
        let stored = to_webp(&gif(&colours(3), 1280, 480), Fit::Within(640, 240)).unwrap();
        let d = WebPDecoder::new(Cursor::new(&stored.bytes)).unwrap();
        assert_eq!(d.dimensions(), (640, 240));
        let square = to_webp(&gif(&colours(3), 300, 200), Fit::Square(128)).unwrap();
        assert_eq!(WebPDecoder::new(Cursor::new(&square.bytes)).unwrap().dimensions(), (128, 128));
        assert_eq!(frames_in_webp(&square.bytes).len(), 3);
    }

    #[test]
    fn an_animated_webp_that_fits_is_kept_as_it_is() {
        let once = to_webp(&gif(&colours(4), 20, 20), Fit::Keep).unwrap().bytes;
        let again = to_webp(&once, Fit::Within(640, 240)).unwrap();
        assert!(again.animated);
        assert_eq!(again.bytes, once);
    }

    #[test]
    fn stills_become_webp_and_keep_their_size() {
        let img = DynamicImage::ImageRgb8(image::RgbImage::from_fn(50, 40, |x, y| image::Rgb([x as u8 * 5, y as u8 * 6, 90])));
        let mut jpeg = Vec::new();
        img.write_to(&mut Cursor::new(&mut jpeg), ImageFormat::Jpeg).unwrap();
        let stored = to_webp(&jpeg, Fit::Keep).unwrap();
        assert!(!stored.animated);
        assert_eq!(format_of(&stored.bytes), Some(Format::WebP));
        assert!(!crate::moderate::is_animated(&stored.bytes));
        let back = image::load_from_memory_with_format(&stored.bytes, ImageFormat::WebP).unwrap();
        assert_eq!((back.width(), back.height()), (50, 40));
        let still_gif = to_webp(&gif(&colours(1), 10, 10), Fit::Keep).unwrap();
        assert!(!still_gif.animated);
        assert_eq!(format_of(&still_gif.bytes), Some(Format::WebP));
        assert_eq!(to_webp(b"not a picture", Fit::Keep).unwrap_err(), NOT_A_PICTURE);
    }

    #[test]
    fn see_through_stills_keep_their_alpha() {
        let img = DynamicImage::ImageRgba8(RgbaImage::from_fn(8, 8, |x, _| Rgba([200, 10, 10, if x < 4 { 0 } else { 255 }])));
        let mut png = Vec::new();
        img.write_to(&mut Cursor::new(&mut png), ImageFormat::Png).unwrap();
        let back = image::load_from_memory(&to_webp(&png, Fit::Keep).unwrap().bytes).unwrap().to_rgba8();
        assert!(back.get_pixel(0, 0).0[3] < 16);
        assert!(back.get_pixel(7, 0).0[3] > 240);
    }

    #[test]
    fn short_animations_are_sampled_whole() {
        assert_eq!(pick(&[0.0; 5]), vec![0, 1, 2, 3, 4]);
        assert_eq!(pick(&[0.0; MAX_SAMPLES]).len(), MAX_SAMPLES);
        let frames = sample_animation(&gif(&colours(6), 30, 20)).unwrap();
        assert_eq!(frames.len(), 6);
        assert!(frames.iter().all(|f| f.starts_with(&[0xFF, 0xD8, 0xFF])));
    }

    #[test]
    fn long_animations_are_capped_spread_and_take_the_scene_changes() {
        let mut diffs = vec![0.0; 200];
        diffs[57] = 0.9;
        diffs[58] = 0.5;
        diffs[150] = 0.3;
        diffs[10] = 0.01;
        let chosen = pick(&diffs);
        assert!(chosen.len() <= MAX_SAMPLES);
        assert_eq!(chosen.first(), Some(&0));
        assert_eq!(chosen.last(), Some(&199));
        for scene in [57, 58, 150] {
            assert!(chosen.contains(&scene), "{scene}");
        }
        assert!(!chosen.contains(&10));
        let busy: Vec<f32> = (0..500).map(|i| if i == 0 { 0.0 } else { 0.5 }).collect();
        assert_eq!(pick(&busy).len(), MAX_SAMPLES);
        let frames = sample_animation(&gif(&colours(40), 16, 16)).unwrap();
        assert_eq!(frames.len(), MAX_SAMPLES);
    }

    #[test]
    fn broken_or_endless_animations_are_refused() {
        let mut cut = gif(&colours(4), 30, 30);
        cut.truncate(cut.len() - 40);
        assert!(sample_animation(&cut).is_err());
        assert_eq!(sample_animation(b"GIF89a").unwrap_err(), UNREADABLE);
        let big = gif(&colours(2), MAX_SIDE + 1, 1);
        assert_eq!(sample_animation(&big).unwrap_err(), TOO_MANY_FRAMES);
        let mut budget = Budget::new(4000, 4000);
        let mut refused = false;
        for _ in 0..20 {
            if budget.take().is_err() {
                refused = true;
                break;
            }
        }
        assert!(refused);
    }

    #[test]
    fn heic_is_named_and_avif_is_not() {
        let mut heic = vec![0, 0, 0, 24];
        heic.extend_from_slice(b"ftypheic\0\0\0\0mif1heic");
        assert!(is_heic(&heic));
        assert_eq!(unknown(&heic), HEIC);
        assert_eq!(to_webp(&heic, Fit::Keep).err(), Some(HEIC));
        let mut mif = vec![0, 0, 0, 24];
        mif.extend_from_slice(b"ftypmif1\0\0\0\0mif1heic");
        assert!(is_heic(&mif));
        let mut avif = vec![0, 0, 0, 24];
        avif.extend_from_slice(b"ftypavif\0\0\0\0mif1avif");
        assert!(!is_heic(&avif));
        let mut avif_mif = vec![0, 0, 0, 24];
        avif_mif.extend_from_slice(b"ftypmif1\0\0\0\0mif1avif");
        assert!(!is_heic(&avif_mif));
        assert!(!is_heic(b"ftyp"));
        assert_eq!(unknown(b"hello there friend"), NOT_A_PICTURE);
    }

    #[test]
    fn a_still_past_the_side_cap_says_so() {
        let img = DynamicImage::new_rgb8(MAX_SIDE + 1, 2);
        let mut png = Vec::new();
        img.write_to(&mut Cursor::new(&mut png), ImageFormat::Png).unwrap();
        assert_eq!(decode_still(&png, Format::Png).err(), Some(TOO_WIDE));
    }

    #[test]
    fn mimes_come_from_the_bytes() {
        assert_eq!(mime_of(&[0xFF, 0xD8, 0xFF, 0xE0]), "image/jpeg");
        assert_eq!(mime_of(b"RIFF\0\0\0\0WEBPVP8 "), WEBP);
        assert_eq!(mime_of(b"GIF89a"), "image/gif");
        assert_eq!(mime_of(b"nope"), "application/octet-stream");
    }

    #[derive(Default)]
    struct Gauge {
        now: AtomicUsize,
        most: AtomicUsize,
        done: AtomicUsize,
    }

    struct Watched {
        bytes: Vec<u8>,
        gauge: Arc<Gauge>,
    }

    impl AsRef<[u8]> for Watched {
        fn as_ref(&self) -> &[u8] {
            &self.bytes
        }
    }

    impl Drop for Watched {
        fn drop(&mut self) {
            let now = self.gauge.now.fetch_add(1, Ordering::SeqCst) + 1;
            self.gauge.most.fetch_max(now, Ordering::SeqCst);
            let since = std::time::Instant::now();
            while self.gauge.most.load(Ordering::SeqCst) < 2 && self.gauge.done.load(Ordering::SeqCst) == 0 && since.elapsed() < Duration::from_secs(5) {
                std::thread::sleep(Duration::from_millis(5));
            }
            std::thread::sleep(Duration::from_millis(150));
            self.gauge.now.fetch_sub(1, Ordering::SeqCst);
            self.gauge.done.fetch_add(1, Ordering::SeqCst);
        }
    }

    fn watched(bytes: Vec<u8>, gauge: &Arc<Gauge>) -> Bytes {
        Bytes::from_owner(Watched { bytes, gauge: gauge.clone() })
    }

    #[tokio::test]
    async fn ten_uploads_sent_together_are_encoded_two_at_a_time() {
        let mut png = Vec::new();
        DynamicImage::new_rgb8(64, 48).write_to(&mut Cursor::new(&mut png), ImageFormat::Png).unwrap();
        let moving = gif(&colours(3), 64, 48);
        let gauge = Arc::new(Gauge::default());
        let mut uploads = tokio::task::JoinSet::new();
        for at in 0..10 {
            let body = watched(if at % 3 == 1 { moving.clone() } else { png.clone() }, &gauge);
            uploads.spawn(async move {
                match at % 3 {
                    0 => crate::chat_images::prepare(body).await.is_ok(),
                    1 => store_animation(body, Fit::Square(96), 512 * 1024).await.is_ok(),
                    _ => crate::about_files::stored_image(body).await.is_ok(),
                }
            });
        }
        assert!(uploads.join_all().await.into_iter().all(|ok| ok), "every upload is stored");
        assert_eq!(gauge.done.load(Ordering::SeqCst), 10);
        assert_eq!(gauge.most.load(Ordering::SeqCst), 2, "pictures encoded at once");
    }
}
