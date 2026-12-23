use std::io::Cursor;
use std::mem::MaybeUninit;
use std::panic::catch_unwind;
use std::ptr;
use std::time::{Duration, Instant};

use libwebp_sys::*;
use tokio::sync::{Semaphore, SemaphorePermit};

use crate::clean;

const PNG_HEAD: &[u8] = b"\x89PNG\r\n\x1a\n";
const MAX_SIDE: u32 = 16383;
const MAX_PIXELS: u64 = 10_000_000;
const MAX_PROFILE: usize = 4 * 1024 * 1024;
const LONGEST: Duration = Duration::from_secs(8);
const METHOD: i32 = 4;
const EFFORT: f32 = 75.0;
const PROFILE_FLAG: u8 = 0x20;
const ALPHA_FLAG: u8 = 0x10;

static PLACE: Semaphore = Semaphore::const_new(1);

pub struct Turn {
    until: Instant,
    _place: SemaphorePermit<'static>,
}

pub async fn turn() -> Option<Turn> {
    turn_by(Instant::now() + LONGEST).await
}

async fn turn_by(until: Instant) -> Option<Turn> {
    let place = tokio::time::timeout_at(until.into(), PLACE.acquire()).await.ok()?.ok()?;
    Some(Turn { until, _place: place })
}

pub fn smaller(png: &[u8], turn: Turn) -> Option<Vec<u8>> {
    let until = turn.until;
    catch_unwind(|| convert(png, plan(png)?, until)).unwrap_or_else(|_| {
        log::error!("webp: the conversion broke, so the png is kept");
        None
    })
}

#[derive(Clone, Copy, Debug, PartialEq)]
struct Plan {
    width: u32,
    height: u32,
    profile: bool,
}

fn plan(png: &[u8]) -> Option<Plan> {
    let mut rest = png.strip_prefix(PNG_HEAD)?;
    let mut size = None;
    let (mut gray, mut profile, mut srgb, mut gamma, mut drawn) = (false, false, false, false, false);
    loop {
        let len = u32::from_be_bytes(rest.get(..4)?.try_into().ok()?) as usize;
        let kind = rest.get(4..8)?;
        let data = rest.get(8..)?.get(..len)?;
        let next = rest.get(12 + len..)?;
        if size.is_none() != (kind == b"IHDR") {
            return None;
        }
        match kind {
            b"iCCP" | b"sRGB" | b"gAMA" | b"cHRM" | b"PLTE" | b"tRNS" if drawn => return None,
            b"IHDR" => {
                let width = u32::from_be_bytes(data.get(..4)?.try_into().ok()?);
                let height = u32::from_be_bytes(data.get(4..8)?.try_into().ok()?);
                let fits = (1..=MAX_SIDE).contains(&width) && (1..=MAX_SIDE).contains(&height);
                if !fits || u64::from(width) * u64::from(height) > MAX_PIXELS || *data.get(8)? > 8 {
                    return None;
                }
                gray = matches!(data.get(9)?, 0 | 4);
                size = Some((width, height));
            }
            b"iCCP" if !profile => profile = true,
            b"sRGB" => srgb = true,
            b"gAMA" | b"cHRM" => gamma = true,
            b"eXIf" if size.is_some_and(|(width, height)| clean::draws_as_is(data, width, height)) => {}
            b"IDAT" => drawn = true,
            b"PLTE" | b"tRNS" | b"pHYs" | b"bKGD" | b"sBIT" => {}
            b"IEND" => break,
            _ => return None,
        }
        rest = next;
    }
    if profile && (gray || srgb) || gamma && !srgb && !profile {
        return None;
    }
    let (width, height) = size?;
    Some(Plan { width, height, profile })
}

fn convert(png: &[u8], plan: Plan, until: Instant) -> Option<Vec<u8>> {
    let (rgba, profile) = decode(png, plan)?;
    if rgba.chunks_exact(4).any(|p| (1..255).contains(&p[3])) {
        return None;
    }
    let plain = encode(&rgba, plan, until)?;
    if !same_pixels(&plain, &rgba, plan) {
        log::warn!("webp: the pixels changed, so the png is kept");
        return None;
    }
    let webp = match profile {
        Some(profile) => with_profile(&plain, &profile, plan)?,
        None => plain,
    };
    (webp.len() < png.len()).then_some(webp)
}

fn decode(bytes: &[u8], plan: Plan) -> Option<(Vec<u8>, Option<Vec<u8>>)> {
    let mut options = png::DecodeOptions::default();
    options.set_ignore_text_chunk(true);
    options.set_skip_ancillary_crc_failures(false);
    let mut decoder = png::Decoder::new_with_options(Cursor::new(bytes), options);
    decoder.set_limits(png::Limits { bytes: MAX_PROFILE });
    decoder.set_transformations(png::Transformations::EXPAND);
    let mut reader = decoder.read_info().ok()?;
    let profile = reader.info().icc_profile.as_ref().map(|p| p.to_vec());
    if plan.profile != profile.is_some() || profile.as_ref().is_some_and(|p| p.get(16..20) != Some(b"RGB ")) {
        return None;
    }
    let mut raw = vec![0; reader.output_buffer_size()?];
    let shown = reader.next_frame(&mut raw).ok()?;
    if (shown.width, shown.height) != (plan.width, plan.height) || shown.bit_depth != png::BitDepth::Eight {
        return None;
    }
    raw.truncate(shown.buffer_size());
    let rgba = match shown.color_type {
        png::ColorType::Rgba => raw,
        png::ColorType::Rgb => raw.chunks_exact(3).flat_map(|p| [p[0], p[1], p[2], 255]).collect(),
        png::ColorType::GrayscaleAlpha => raw.chunks_exact(2).flat_map(|p| [p[0], p[0], p[0], p[1]]).collect(),
        png::ColorType::Grayscale => raw.iter().flat_map(|&g| [g, g, g, 255]).collect(),
        png::ColorType::Indexed => return None,
    };
    (rgba.len() == plan.width as usize * plan.height as usize * 4).then_some((rgba, profile))
}

unsafe extern "C" fn in_time(_percent: i32, picture: *const WebPPicture) -> i32 {
    let until = unsafe { *(*picture).user_data.cast::<Instant>() };
    i32::from(Instant::now() < until)
}

fn encode(rgba: &[u8], plan: Plan, mut until: Instant) -> Option<Vec<u8>> {
    if rgba.len() != plan.width as usize * plan.height as usize * 4 {
        return None;
    }
    unsafe {
        let abi = WEBP_ENCODER_ABI_VERSION as i32;
        let mut config = MaybeUninit::<WebPConfig>::zeroed();
        if WebPConfigInitInternal(config.as_mut_ptr(), WebPPreset::WEBP_PRESET_DEFAULT, EFFORT, abi) == 0 {
            return None;
        }
        let mut config = config.assume_init();
        config.lossless = 1;
        config.exact = 1;
        config.method = METHOD;
        let mut picture = MaybeUninit::<WebPPicture>::zeroed();
        if WebPPictureInitInternal(picture.as_mut_ptr(), abi) == 0 {
            return None;
        }
        let mut picture = picture.assume_init();
        let mut out = MaybeUninit::<WebPMemoryWriter>::zeroed().assume_init();
        WebPMemoryWriterInit(&mut out);
        picture.use_argb = 1;
        picture.width = plan.width as i32;
        picture.height = plan.height as i32;
        picture.writer = Some(WebPMemoryWrite);
        picture.custom_ptr = ptr::from_mut(&mut out).cast();
        picture.progress_hook = Some(in_time);
        picture.user_data = ptr::from_mut(&mut until).cast();
        let made = WebPPictureImportRGBA(&mut picture, rgba.as_ptr(), plan.width as i32 * 4) != 0 && WebPEncode(&config, &mut picture) != 0;
        let bytes = (made && !out.mem.is_null()).then(|| std::slice::from_raw_parts(out.mem, out.size).to_vec());
        WebPPictureFree(&mut picture);
        WebPMemoryWriterClear(&mut out);
        bytes
    }
}

fn same_pixels(webp: &[u8], rgba: &[u8], plan: Plan) -> bool {
    let (mut width, mut height) = (0, 0);
    unsafe {
        let drawn = WebPDecodeRGBA(webp.as_ptr(), webp.len(), &mut width, &mut height);
        if drawn.is_null() {
            return false;
        }
        let same = (width, height) == (plan.width as i32, plan.height as i32) && std::slice::from_raw_parts(drawn, rgba.len()) == rgba;
        WebPFree(drawn.cast());
        same
    }
}

fn with_profile(plain: &[u8], profile: &[u8], plan: Plan) -> Option<Vec<u8>> {
    let picture = plain.get(12..)?;
    if !picture.starts_with(b"VP8L") {
        return None;
    }
    let see_through = picture.get(12)? & 0x10 != 0;
    let mut flags = PROFILE_FLAG;
    if see_through {
        flags |= ALPHA_FLAG;
    }
    let mut out = Vec::with_capacity(plain.len() + profile.len() + 32);
    out.extend_from_slice(b"RIFF\0\0\0\0WEBPVP8X\x0a\0\0\0");
    out.extend_from_slice(&[flags, 0, 0, 0]);
    out.extend_from_slice(&(plan.width - 1).to_le_bytes()[..3]);
    out.extend_from_slice(&(plan.height - 1).to_le_bytes()[..3]);
    out.extend_from_slice(b"ICCP");
    out.extend_from_slice(&u32::try_from(profile.len()).ok()?.to_le_bytes());
    out.extend_from_slice(profile);
    if profile.len() % 2 == 1 {
        out.push(0);
    }
    out.extend_from_slice(picture);
    let size = u32::try_from(out.len() - 8).ok()?;
    out[4..8].copy_from_slice(&size.to_le_bytes());
    Some(out)
}

#[cfg(test)]
pub mod tests {
    use super::*;

    use png::{BitDepth, ColorType};

    fn chunk(kind: &[u8; 4], data: &[u8]) -> Vec<u8> {
        let mut out = Vec::new();
        let mut crc = !0u32;
        for byte in kind.iter().chain(data) {
            crc ^= u32::from(*byte);
            for _ in 0..8 {
                crc = if crc & 1 == 1 { crc >> 1 ^ 0xedb8_8320 } else { crc >> 1 };
            }
        }
        out.extend_from_slice(&(data.len() as u32).to_be_bytes());
        out.extend_from_slice(kind);
        out.extend_from_slice(data);
        out.extend_from_slice(&(!crc).to_be_bytes());
        out
    }

    fn with(png: &[u8], kind: &[u8; 4], data: &[u8]) -> Vec<u8> {
        [&png[..33], &chunk(kind, data), &png[33..]].concat()
    }

    fn made(width: u32, height: u32, color: ColorType, depth: BitDepth, raw: &[u8], set: impl FnOnce(&mut png::Encoder<&mut Vec<u8>>)) -> Vec<u8> {
        let mut out = Vec::new();
        let mut encoder = png::Encoder::new(&mut out, width, height);
        encoder.set_color(color);
        encoder.set_depth(depth);
        encoder.set_compression(png::Compression::Fast);
        set(&mut encoder);
        encoder.write_header().unwrap().write_image_data(raw).unwrap();
        out
    }

    pub fn screen(width: u32, height: u32) -> Vec<u8> {
        let raw: Vec<u8> = (0..height).flat_map(|y| (0..width).flat_map(move |x| [(x / 40) as u8, (y / 30) as u8, ((x / 7 + y / 11) % 5) as u8 * 50])).collect();
        made(width, height, ColorType::Rgb, BitDepth::Eight, &raw, |_| {})
    }

    fn see_through() -> (Vec<u8>, Vec<u8>) {
        let raw: Vec<u8> = (0..64u32).flat_map(|y| (0..64u32).flat_map(move |x| [(x * 4) as u8, (y * 4) as u8, 90, if x < 32 { 0 } else { 255 }])).collect();
        (made(64, 64, ColorType::Rgba, BitDepth::Eight, &raw, |_| {}), raw)
    }

    fn profile(space: &[u8; 4], len: usize) -> Vec<u8> {
        let mut out: Vec<u8> = (0..len).map(|i| (i * i * 31 >> 5) as u8).collect();
        out[16..20].copy_from_slice(space);
        out
    }

    fn profiled(color: ColorType, raw: &[u8], icc: Vec<u8>) -> Vec<u8> {
        let mut info = png::Info::with_size(64, 64);
        info.color_type = color;
        info.bit_depth = BitDepth::Eight;
        info.icc_profile = Some(icc.into());
        let mut out = Vec::new();
        png::Encoder::with_info(&mut out, info).unwrap().write_header().unwrap().write_image_data(raw).unwrap();
        out
    }

    pub fn noted_with_profile() -> (Vec<u8>, Vec<u8>) {
        let icc = profile(b"RGB ", 601);
        let raw: Vec<u8> = (0..64 * 64u32).flat_map(|i| [(i * i) as u8, (i * 7) as u8, (i / 64) as u8]).collect();
        let mut png = profiled(ColorType::Rgb, &raw, icc.clone());
        let note = clean::tests::NOTE;
        for (kind, head) in [(b"tEXt", "Comment\0"), (b"iTXt", "XML:com.adobe.xmp\0\0\0\0\0"), (b"prVt", "")] {
            png = with(&png, kind, &[head.as_bytes(), note].concat());
        }
        png = with(&png, b"eXIf", &clean::tests::sized_exif(72));
        (png, icc)
    }

    fn soon() -> Instant {
        Instant::now() + Duration::from_secs(60)
    }

    fn convert_now(png: &[u8]) -> Option<Vec<u8>> {
        convert(png, plan(png)?, soon())
    }

    pub fn pixels(webp: &[u8]) -> (u32, u32, Vec<u8>) {
        let (mut width, mut height) = (0, 0);
        unsafe {
            let drawn = WebPDecodeRGBA(webp.as_ptr(), webp.len(), &mut width, &mut height);
            assert!(!drawn.is_null());
            let out = std::slice::from_raw_parts(drawn, width as usize * height as usize * 4).to_vec();
            WebPFree(drawn.cast());
            (width as u32, height as u32, out)
        }
    }

    fn icc(webp: &[u8]) -> Option<Vec<u8>> {
        let at = webp.windows(4).position(|w| w == b"ICCP")?;
        let len = u32::from_le_bytes(webp[at + 4..at + 8].try_into().unwrap()) as usize;
        Some(webp[at + 8..at + 8 + len].to_vec())
    }

    #[test]
    fn colours_hidden_under_full_transparency_are_kept() {
        let (png, raw) = see_through();
        let webp = convert_now(&png).unwrap();
        assert!(webp.len() < png.len());
        assert_eq!(pixels(&webp), (64, 64, raw));
    }

    #[test]
    fn a_half_transparent_picture_stays_a_png() {
        for alpha in [1, 128, 254] {
            let (_, mut raw) = see_through();
            raw[4 * 700 + 3] = alpha;
            let png = made(64, 64, ColorType::Rgba, BitDepth::Eight, &raw, |_| {});
            assert!(convert_now(&png).is_none(), "{alpha}");
        }
    }

    #[test]
    fn grey_palette_and_low_bit_pictures_keep_their_pixels() {
        let noisy: Vec<u8> = (0..64 * 64u32).map(|i| (i / 64 * 3 + i % 64 / 8) as u8).collect();
        let grey = made(64, 64, ColorType::Grayscale, BitDepth::Eight, &noisy, |_| {});
        let want: Vec<u8> = noisy.iter().flat_map(|&g| [g, g, g, 255]).collect();
        assert_eq!(pixels(&convert_now(&grey).unwrap()).2, want);

        let both: Vec<u8> = noisy.iter().flat_map(|&g| [g, if g > 90 { 255 } else { 0 }]).collect();
        let grey = made(64, 64, ColorType::GrayscaleAlpha, BitDepth::Eight, &both, |_| {});
        let want: Vec<u8> = noisy.iter().flat_map(|&g| [g, g, g, if g > 90 { 255 } else { 0 }]).collect();
        assert_eq!(pixels(&convert_now(&grey).unwrap()).2, want);

        let index: Vec<u8> = (0..64 * 64u32).map(|i| (i % 3) as u8).collect();
        let palette = made(64, 64, ColorType::Indexed, BitDepth::Eight, &index, |e| {
            e.set_palette(vec![1, 2, 3, 40, 50, 60, 250, 240, 230]);
            e.set_trns(vec![0]);
        });
        let want: Vec<u8> = index.iter().flat_map(|&i| [[1, 2, 3, 0], [40, 50, 60, 255], [250, 240, 230, 255]][i as usize]).collect();
        assert_eq!(pixels(&convert_now(&palette).unwrap()).2, want);

        let bits = made(512, 512, ColorType::Grayscale, BitDepth::One, &[0b1010_0000; 64 * 512], |_| {});
        let row: Vec<u8> = (0..512).flat_map(|x| [[255; 4], [0, 0, 0, 255], [255; 4], [0, 0, 0, 255], [0, 0, 0, 255]][if x % 8 > 3 { 4 } else { x % 8 }]).collect();
        assert_eq!(pixels(&convert_now(&bits).unwrap()).2, row.repeat(512));
    }

    #[test]
    fn a_colour_profile_is_kept_byte_for_byte() {
        let (_, raw) = see_through();
        for len in [600, 601] {
            let icc_in = profile(b"RGB ", len);
            let webp = convert_now(&profiled(ColorType::Rgba, &raw, icc_in.clone())).unwrap();
            assert_eq!(icc(&webp).unwrap(), icc_in);
            assert_eq!(webp[20], PROFILE_FLAG | ALPHA_FLAG);
            assert_eq!(u32::from_le_bytes(webp[4..8].try_into().unwrap()) as usize, webp.len() - 8);
            assert_eq!(pixels(&webp), (64, 64, raw.clone()));
        }
        let solid: Vec<u8> = (0..64 * 64u32).flat_map(|i| [(i * i) as u8, (i * 7) as u8, (i / 64) as u8]).collect();
        let webp = convert_now(&profiled(ColorType::Rgb, &solid, profile(b"RGB ", 600))).unwrap();
        assert_eq!(webp[20], PROFILE_FLAG);
    }

    #[test]
    fn a_picture_whose_colours_a_webp_can_not_say_stays_a_png() {
        let (png, raw) = see_through();
        assert!(convert_now(&profiled(ColorType::Rgba, &raw, profile(b"CMYK", 600))).is_none());
        let grey: Vec<u8> = raw.chunks(4).map(|p| p[0]).collect();
        assert!(plan(&profiled(ColorType::Grayscale, &grey, profile(b"GRAY", 600))).is_none());
        assert!(convert_now(&with(&png, b"iCCP", b"broken\0\0not deflate")).is_none());
        let gamma = with(&png, b"gAMA", &45455u32.to_be_bytes());
        assert!(plan(&gamma).is_none());
        assert!(plan(&with(&gamma, b"sRGB", &[0])).is_some());
        assert!(plan(&with(&png, b"cICP", &[12, 13, 0, 1])).is_none());
        assert!(plan(&with(&png, b"abCd", &[1])).is_none());
    }

    #[test]
    fn a_picture_shown_turned_or_at_another_size_stays_a_png() {
        let (png, _) = see_through();
        let sent = |kind, data: &[u8]| clean::clean(&with(&png, kind, data), "image/png");
        assert!(plan(&with(&png, b"eXIf", &clean::tests::turned(1))).is_some());
        assert!(plan(&sent(b"eXIf", &clean::tests::turned(1))).is_some());
        assert!(plan(&sent(b"tEXt", b"Comment\0hello")).is_some());
        assert!(plan(&with(&png, b"tEXt", b"Comment\0hello")).is_none());
        for turn in 2..=8 {
            assert!(plan(&sent(b"eXIf", &clean::tests::turned(turn))).is_none());
            let xmp = format!("XML:com.adobe.xmp\0\0\0\0\0<a tiff:Orientation=\"{turn}\"/>");
            assert!(plan(&sent(b"iTXt", xmp.as_bytes())).is_none());
        }
        let sized = with(&screen(60, 40), b"eXIf", &clean::tests::sized_exif(144));
        assert!(plan(&clean::clean(&sized, "image/png")).is_some());
        assert!(plan(&sent(b"eXIf", &clean::tests::sized_exif(144))).is_none());
    }

    #[test]
    fn deep_animated_huge_and_broken_pictures_stay_as_they_are() {
        let deep = made(8, 8, ColorType::Rgb, BitDepth::Sixteen, &[7; 8 * 8 * 6], |_| {});
        assert!(plan(&deep).is_none());
        let animated = made(8, 8, ColorType::Rgb, BitDepth::Eight, &[7; 8 * 8 * 3], |e| e.set_animated(1, 0).unwrap());
        assert!(plan(&animated).is_none());
        assert!(plan(&made(16384, 1, ColorType::Grayscale, BitDepth::Eight, &[7; 16384], |_| {})).is_none());
        assert!(plan(&made(16383, 1, ColorType::Grayscale, BitDepth::Eight, &[7; 16383], |_| {})).is_some());
        assert!(plan(&made(4000, 2501, ColorType::Grayscale, BitDepth::One, &[7; 500 * 2501], |_| {})).is_none());
        assert!(plan(&made(4000, 2500, ColorType::Grayscale, BitDepth::One, &[7; 500 * 2500], |_| {})).is_some());
        let (png, _) = see_through();
        for cut in [0, 7, 8, 20, 33, 60, png.len() - 1] {
            assert!(plan(&png[..cut]).is_none(), "{cut}");
        }
        let mut flipped = png.clone();
        let middle = png.len() / 2;
        flipped[middle] ^= 0xff;
        assert!(convert_now(&flipped).is_none());
        let short = made(64, 32, ColorType::Rgba, BitDepth::Eight, &[9; 64 * 32 * 4], |_| {});
        let mut tall = short[33..].to_vec();
        let head: Vec<u8> = [64u32.to_be_bytes().as_slice(), &64u32.to_be_bytes(), &[8, 6, 0, 0, 0]].concat();
        tall.splice(..0, [PNG_HEAD, &chunk(b"IHDR", &head)].concat());
        assert!(plan(&tall).is_some());
        assert!(convert_now(&tall).is_none());
    }

    #[test]
    fn a_webp_that_is_not_smaller_is_not_used() {
        let mut flat = profile(b"RGB ", 4000);
        flat[20..].fill(0);
        let png = profiled(ColorType::Rgb, &[7; 64 * 64 * 3], flat);
        assert!(png.len() < 4000);
        let plan = plan(&png).unwrap();
        assert!(decode(&png, plan).is_some());
        assert!(convert(&png, plan, soon()).is_none());
    }

    #[tokio::test]
    async fn one_at_a_time_and_the_png_is_kept_when_time_runs_out() {
        let png = screen(1600, 1000);
        let plan = plan(&png).unwrap();
        let (rgba, _) = decode(&png, plan).unwrap();
        assert!(encode(&rgba, plan, Instant::now()).is_none());
        let held = turn_by(soon()).await.unwrap();
        assert!(turn_by(Instant::now() + Duration::from_millis(50)).await.is_none());
        assert!(smaller(&png, held).is_some());
        let late = Turn { until: Instant::now(), ..turn_by(soon()).await.unwrap() };
        assert!(smaller(&png, late).is_none());
        assert!(turn_by(soon()).await.is_some());
    }
}
