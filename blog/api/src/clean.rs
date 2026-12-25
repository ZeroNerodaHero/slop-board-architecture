use std::io::Read;

use flate2::read::ZlibDecoder;
use flate2::Crc;

const EXIF: &[u8] = b"Exif\0";
const EXIF_PREFIX: usize = 6;
const ICC: &[u8] = b"ICC_PROFILE\0";
const JFIF_LEN: usize = 14;
const ADOBE_LEN: usize = 12;

const PNG_DRAWN: [&[u8; 4]; 21] = [
    b"CgBI", b"IHDR", b"PLTE", b"IDAT", b"IEND", b"tRNS", b"gAMA", b"cHRM", b"sRGB", b"iCCP", b"cICP", b"mDCV", b"mDCv", b"cLLI", b"cLLi", b"sBIT", b"bKGD",
    b"pHYs", b"acTL", b"fcTL", b"fdAT",
];
const PNG_XMP: &[u8] = b"XML:com.adobe.xmp";
const PNG_RAW_EXIF: &[u8] = b"Raw profile type exif";
const MAX_TEXT: u64 = 1024 * 1024;
const LEAST_TEXT: u64 = 1024;

const GIF_APPS: [&[u8; 11]; 3] = [b"NETSCAPE2.0", b"ANIMEXTS1.0", b"ICCRGBG1012"];

const WEBP_DRAWN: [&[u8; 4]; 7] = [b"VP8X", b"ICCP", b"ANIM", b"ANMF", b"ALPH", b"VP8 ", b"VP8L"];
const WEBP_FRAME_DRAWN: [&[u8; 4]; 3] = [b"ALPH", b"VP8 ", b"VP8L"];
const WEBP_FRAME_HEAD: usize = 16;
const WEBP_SMALLEST: usize = 20;
const WEBP_PICTURE: [&[u8; 4]; 3] = [b"ANMF", b"VP8 ", b"VP8L"];
const WEBP_MOST_OVERSTATED: usize = 8;
const WEBP_EXIF_FLAG: u8 = 0x08;
const WEBP_XMP_FLAG: u8 = 0x04;

pub fn clean(bytes: &[u8], mime: &str) -> Vec<u8> {
    match mime {
        "image/png" => png(bytes),
        "image/webp" => webp(bytes),
        "image/gif" => gif(bytes),
        _ => jpeg(bytes),
    }
}

pub fn is_cut(bytes: &[u8], mime: &str) -> bool {
    match mime {
        "image/png" => cut_png(bytes),
        "image/webp" => cut_webp(bytes),
        "image/gif" => cut_gif(bytes),
        _ => false,
    }
}

fn cut_png(b: &[u8]) -> bool {
    let mut at = 8;
    while let Some(head) = b.get(at..at + 8) {
        if head[4..] == *b"IEND" {
            return false;
        }
        at = (at + 12).saturating_add(u32::from_be_bytes([head[0], head[1], head[2], head[3]]) as usize);
    }
    at != b.len()
}

fn cut_gif(b: &[u8]) -> bool {
    let mut at = 13 + gif_table(b.get(10).copied().unwrap_or(0));
    while let Some(&kind) = b.get(at) {
        at += match kind {
            0x2c => 11 + gif_table(b.get(at + 9).copied().unwrap_or(0)),
            0x21 => 2,
            0 => {
                at += 1;
                continue;
            }
            _ => return false,
        };
        loop {
            let Some(&len) = b.get(at) else {
                return true;
            };
            at += 1 + usize::from(len);
            if len == 0 {
                break;
            }
        }
    }
    at > b.len()
}

fn cut_webp(b: &[u8]) -> bool {
    let told = le32(b, 4).saturating_add(8);
    let short = told.saturating_sub(b.len());
    let b = if told >= WEBP_SMALLEST { &b[..told.min(b.len())] } else { b };
    let mut at = 12;
    let mut end = 12;
    let mut pictured = false;
    while at + 8 <= b.len() {
        let len = le32(b, at + 4);
        end = (at + 8).saturating_add(len);
        if end > b.len() && WEBP_DRAWN.iter().any(|drawn| b[at..at + 4] == drawn[..]) {
            return true;
        }
        pictured |= WEBP_PICTURE.iter().any(|kind| b[at..at + 4] == kind[..]);
        at = end.saturating_add(len % 2);
    }
    let ends_whole = end == b.len() || at == b.len();
    short > 0 && !(pictured && ends_whole && short <= WEBP_MOST_OVERSTATED)
}

struct Tiff<'a> {
    bytes: &'a [u8],
    big: bool,
}

struct Entry {
    kind: u32,
    count: u32,
    at: usize,
}

impl<'a> Tiff<'a> {
    fn open(bytes: &'a [u8]) -> Option<Tiff<'a>> {
        let big = match bytes.get(..4)? {
            b"II*\0" => false,
            b"MM\0*" => true,
            _ => return None,
        };
        Some(Tiff { bytes, big })
    }

    fn short(&self, at: usize) -> Option<u32> {
        let b = self.bytes.get(at..at.checked_add(2)?)?.try_into().ok()?;
        Some(u32::from(if self.big { u16::from_be_bytes(b) } else { u16::from_le_bytes(b) }))
    }

    fn long(&self, at: usize) -> Option<u32> {
        let b = self.bytes.get(at..at.checked_add(4)?)?.try_into().ok()?;
        Some(if self.big { u32::from_be_bytes(b) } else { u32::from_le_bytes(b) })
    }

    fn find(&self, dir: usize, tag: u32) -> Option<Entry> {
        for i in 0..self.short(dir)? as usize {
            let at = dir + 2 + i * 12;
            if self.short(at)? == tag {
                return Some(Entry { kind: self.short(at + 2)?, count: self.long(at + 4)?, at: at + 8 });
            }
        }
        None
    }

    fn number(&self, dir: usize, tag: u32) -> Option<u32> {
        match self.find(dir, tag)? {
            Entry { kind: 3, count: 1, at } => self.short(at),
            Entry { kind: 4, count: 1, at } => self.long(at),
            _ => None,
        }
    }

    fn ratio(&self, dir: usize, tag: u32) -> Option<[u32; 2]> {
        let Entry { kind: 5, count: 1, at } = self.find(dir, tag)? else {
            return None;
        };
        let at = self.long(at)? as usize;
        Some([self.long(at)?, self.long(at.checked_add(4)?)?])
    }

    fn turn(&self) -> Option<u8> {
        let Entry { kind: 3, count: 1, at } = self.find(self.long(4)? as usize, 0x112)? else {
            return None;
        };
        self.short(at).filter(|turn| (1..=8).contains(turn)).map(|turn| turn as u8)
    }

    fn drawn_size(&self) -> Option<[u32; 6]> {
        let dir = self.long(4)? as usize;
        let (x, y) = (self.ratio(dir, 0x11a)?, self.ratio(dir, 0x11b)?);
        if self.number(dir, 0x128)? != 2 || [x, y].iter().all(|r| u64::from(r[0]) == 72 * u64::from(r[1])) {
            return None;
        }
        let sub = self.number(dir, 0x8769)? as usize;
        Some([x[0], x[1], y[0], y[1], self.number(sub, 0xa002)?, self.number(sub, 0xa003)?])
    }
}

pub fn draws_as_is(exif: &[u8], width: u32, height: u32) -> bool {
    Tiff::open(exif).is_some_and(|tiff| tiff.turn().unwrap_or(1) == 1 && tiff.drawn_size().is_none_or(|size| size[4..] == [width, height]))
}

fn unprefixed(exif: &[u8]) -> &[u8] {
    if exif.starts_with(EXIF) {
        exif.get(EXIF_PREFIX..).unwrap_or_default()
    } else {
        exif
    }
}

fn bare_exif(exif: &[u8]) -> Option<Vec<u8>> {
    let inner = unprefixed(exif);
    let tiff = Tiff::open(inner)?;
    let turn = tiff.turn().unwrap_or(1);
    let size = tiff.drawn_size();
    if turn == 1 && size.is_none() {
        return None;
    }
    let mut out = exif[..exif.len() - inner.len()].to_vec();
    let entry = |out: &mut Vec<u8>, tag: u16, kind: u16, value: u32| {
        out.extend_from_slice(&tag.to_le_bytes());
        out.extend_from_slice(&kind.to_le_bytes());
        out.extend_from_slice(&1u32.to_le_bytes());
        out.extend_from_slice(&value.to_le_bytes());
    };
    out.extend_from_slice(b"II*\0\x08\0\0\0");
    out.extend_from_slice(&[if size.is_some() { 5 } else { 1 }, 0]);
    entry(&mut out, 0x112, 3, u32::from(turn));
    if let Some([xn, xd, yn, yd, w, h]) = size {
        entry(&mut out, 0x11a, 5, 74);
        entry(&mut out, 0x11b, 5, 82);
        entry(&mut out, 0x128, 3, 2);
        entry(&mut out, 0x8769, 4, 90);
        for n in [0, xn, xd, yn, yd] {
            out.extend_from_slice(&n.to_le_bytes());
        }
        out.extend_from_slice(&[2, 0]);
        entry(&mut out, 0xa002, 4, w);
        entry(&mut out, 0xa003, 4, h);
    }
    out.extend_from_slice(&[0; 4]);
    Some(out)
}

fn segment(out: &mut Vec<u8>, kind: u8, body: &[u8]) {
    out.extend_from_slice(&[0xff, kind]);
    out.extend_from_slice(&(body.len() as u16 + 2).to_be_bytes());
    out.extend_from_slice(body);
}

fn scan_end(b: &[u8], mut at: usize) -> usize {
    while let Some(skip) = b[at..].iter().position(|&x| x == 0xff) {
        let mark = at + skip;
        let Some(run) = b[mark..].iter().position(|&x| x != 0xff) else {
            break;
        };
        if !matches!(b[mark + run], 0 | 0xd0..=0xd7) {
            return mark;
        }
        at = mark + run + 1;
    }
    b.len()
}

fn jpeg(b: &[u8]) -> Vec<u8> {
    let mut out = b[..2].to_vec();
    let mut at = 2;
    let mut noted = false;
    while let Some(skip) = b[at..].iter().position(|&x| x == 0xff) {
        at += skip;
        let Some(fill) = b[at..].iter().position(|&x| x != 0xff) else {
            break;
        };
        let kind = b[at + fill];
        at += fill + 1;
        match kind {
            0 | 1 | 0xd0..=0xd7 => continue,
            0xd8 => {
                out.extend_from_slice(&[0xff, kind]);
                continue;
            }
            0xd9 => {
                out.extend_from_slice(&[0xff, kind]);
                break;
            }
            _ => {}
        }
        let Some(len) = b.get(at..at + 2) else {
            break;
        };
        let start = at + 2;
        let end = (at + usize::from(u16::from_be_bytes([len[0], len[1]]))).clamp(start, b.len());
        let body = &b[start..end];
        match kind {
            0xc0..=0xc7 | 0xc9..=0xcf | 0xda..=0xdf => {
                out.extend_from_slice(&[0xff, kind]);
                out.extend_from_slice(&b[at..end]);
            }
            0xe0 if body.starts_with(b"JFIF\0") && body.len() >= JFIF_LEN => {
                let mut head = body[..JFIF_LEN].to_vec();
                head[JFIF_LEN - 2..].fill(0);
                segment(&mut out, kind, &head);
            }
            0xe1 if body.starts_with(EXIF) && !noted => {
                noted = true;
                if let Some(exif) = bare_exif(body) {
                    segment(&mut out, kind, &exif);
                }
            }
            0xe2 if body.starts_with(ICC) => segment(&mut out, kind, body),
            0xee if body.starts_with(b"Adobe") && body.len() >= ADOBE_LEN => segment(&mut out, kind, &body[..ADOBE_LEN]),
            _ => {}
        }
        at = end;
        if kind == 0xda {
            at = scan_end(b, end);
            out.extend_from_slice(&b[end..at]);
        }
    }
    out
}

fn crc(parts: &[&[u8]]) -> [u8; 4] {
    let mut crc = Crc::new();
    for part in parts {
        crc.update(part);
    }
    crc.sum().to_be_bytes()
}

fn png_chunk(out: &mut Vec<u8>, kind: &[u8; 4], body: &[u8]) {
    out.extend_from_slice(&(body.len() as u32).to_be_bytes());
    out.extend_from_slice(kind);
    out.extend_from_slice(body);
    out.extend_from_slice(&crc(&[kind, body]));
}

fn inflated(b: &[u8], budget: &mut u64) -> Option<Vec<u8>> {
    if *budget == 0 {
        return None;
    }
    let mut out = Vec::new();
    let mut text = ZlibDecoder::new(b).take(*budget);
    let read = text.read_to_end(&mut out);
    *budget = budget.saturating_sub(text.get_ref().total_out().max(LEAST_TEXT));
    read.ok()?;
    Some(out)
}

fn cut(b: &[u8]) -> Option<(&[u8], &[u8])> {
    let at = b.iter().position(|&x| x == 0)?;
    Some((&b[..at], &b[at + 1..]))
}

fn xmp_turn(text: &[u8]) -> Option<u8> {
    let name = b"tiff:Orientation";
    let at = text.windows(name.len()).position(|w| w == name)? + name.len();
    let digit = *text[at..].iter().find(|x| !matches!(x, b'=' | b'"' | b'\'' | b'>' | b' '))?;
    (b'1'..=b'8').contains(&digit).then(|| digit - b'0')
}

fn raw_exif_turn(text: &[u8]) -> Option<u8> {
    let hex = text.splitn(4, |&x| x == b'\n').nth(3)?;
    let digits: Vec<u8> = hex.iter().filter_map(|&x| char::from(x).to_digit(16)).map(|x| x as u8).collect();
    let exif: Vec<u8> = digits.chunks_exact(2).map(|p| p[0] << 4 | p[1]).collect();
    Tiff::open(unprefixed(&exif))?.turn()
}

fn text_turn(kind: &[u8], body: &[u8], budget: &mut u64) -> Option<u8> {
    let (name, rest) = cut(body)?;
    match kind {
        b"iTXt" if name == PNG_XMP => {
            let packed = *rest.first()? == 1;
            let text = cut(cut(rest.get(2..)?)?.1)?.1;
            if packed {
                xmp_turn(&inflated(text, budget)?)
            } else {
                xmp_turn(text)
            }
        }
        b"tEXt" if name == PNG_RAW_EXIF => raw_exif_turn(rest),
        b"zTXt" if name == PNG_RAW_EXIF => raw_exif_turn(&inflated(rest.get(1..)?, budget)?),
        _ => None,
    }
}

fn png_turns(b: &[u8]) -> Vec<u8> {
    let (mut exif, mut text) = (None, None);
    let mut budget = MAX_TEXT;
    let mut at = 8;
    while let Some(head) = b.get(at..at + 8) {
        let kind = &head[4..];
        let start = at + 8;
        let end = start.saturating_add(u32::from_be_bytes([head[0], head[1], head[2], head[3]]) as usize);
        let Some(sum) = b.get(end..end.saturating_add(4)) else {
            break;
        };
        if kind == b"IDAT" {
            break;
        }
        let body = &b[start..end];
        if kind == b"eXIf" && exif.is_none() && sum == crc(&[kind, body]) && Tiff::open(body).is_some() {
            exif = Some(body);
        }
        if text.is_none() && sum == crc(&[kind, body]) {
            text = text_turn(kind, body, &mut budget);
        }
        at = end + 4;
    }
    let mut out = Vec::new();
    let turn = exif.and_then(Tiff::open).and_then(|t| t.turn()).unwrap_or(1);
    if let Some(exif) = exif.and_then(bare_exif) {
        png_chunk(&mut out, b"eXIf", &exif);
    }
    if let Some(other) = text.filter(|&other| other != turn) {
        let mut body = PNG_XMP.to_vec();
        body.extend_from_slice(&[0; 5]);
        body.extend_from_slice(
            format!(
                "<x:xmpmeta xmlns:x=\"adobe:ns:meta/\"><rdf:RDF xmlns:rdf=\"http://www.w3.org/1999/02/22-rdf-syntax-ns#\"><rdf:Description rdf:about=\"\" xmlns:tiff=\"http://ns.adobe.com/tiff/1.0/\" tiff:Orientation=\"{other}\"/></rdf:RDF></x:xmpmeta>"
            )
            .as_bytes(),
        );
        png_chunk(&mut out, b"iTXt", &body);
    }
    out
}

fn png(b: &[u8]) -> Vec<u8> {
    let mut out = b[..8].to_vec();
    let mut noted = false;
    let mut at = 8;
    while let Some(head) = b.get(at..at + 8) {
        let kind = &head[4..];
        let len = u32::from_be_bytes([head[0], head[1], head[2], head[3]]) as usize;
        let end = (at + 12).saturating_add(len).min(b.len());
        if PNG_DRAWN.iter().any(|drawn| kind == *drawn) {
            out.extend_from_slice(&b[at..end]);
        }
        match kind {
            b"IHDR" if !noted => {
                noted = true;
                out.extend(png_turns(b));
            }
            b"IEND" => break,
            _ => {}
        }
        at = end;
    }
    out
}

fn gif_table(packed: u8) -> usize {
    if packed & 0x80 == 0 {
        0
    } else {
        3 << ((packed & 7) + 1)
    }
}

fn gif_blocks_end(b: &[u8], mut at: usize) -> usize {
    while let Some(&len) = b.get(at) {
        at += 1 + usize::from(len);
        if len == 0 {
            break;
        }
    }
    at.min(b.len())
}

fn gif(b: &[u8]) -> Vec<u8> {
    let mut at = (13 + gif_table(b[10])).min(b.len());
    let mut out = b[..at].to_vec();
    while let Some(&kind) = b.get(at) {
        let (head, drawn) = match kind {
            0x2c => (11 + gif_table(b.get(at + 9).copied().unwrap_or(0)), true),
            0x21 => (2, b.get(at + 1) == Some(&0xf9) || b.get(at + 3..at + 14).is_some_and(|name| b[at + 1] == 0xff && GIF_APPS.iter().any(|app| name == *app))),
            0 => {
                out.push(0);
                at += 1;
                continue;
            }
            _ => {
                out.push(0x3b);
                break;
            }
        };
        let end = gif_blocks_end(b, at + head);
        if drawn {
            out.extend_from_slice(&b[at..end]);
        }
        at = end;
    }
    out
}

fn le32(b: &[u8], at: usize) -> usize {
    u32::from_le_bytes([b[at], b[at + 1], b[at + 2], b[at + 3]]) as usize
}

fn webp_frame(body: &[u8]) -> Option<Vec<u8>> {
    let mut out = body.get(..WEBP_FRAME_HEAD)?.to_vec();
    let mut at = WEBP_FRAME_HEAD;
    while at < body.len() {
        body.get(at..at + 8)?;
        let len = le32(body, at + 4);
        let end = (at + 8).checked_add(len)?.checked_add(len % 2)?;
        let part = body.get(at..end)?;
        if WEBP_FRAME_DRAWN.iter().any(|kind| part[..4] == kind[..]) {
            out.extend_from_slice(part);
        }
        at = end;
    }
    Some(out)
}

fn webp(b: &[u8]) -> Vec<u8> {
    let told = le32(b, 4).saturating_add(8);
    let b = if told >= WEBP_SMALLEST { &b[..told.min(b.len())] } else { b };
    let mut out = b[..12].to_vec();
    let mut flags = None;
    let mut exif = None;
    let mut missing = 0;
    let mut at = 12;
    while at + 8 <= b.len() {
        let kind = &b[at..at + 4];
        let len = le32(b, at + 4);
        let end = (at + 8).saturating_add(len);
        let body = &b[at + 8..end.min(b.len())];
        if kind == b"EXIF" && exif.is_none() {
            exif = Some(bare_exif(body));
        }
        if WEBP_DRAWN.iter().any(|drawn| kind == *drawn) {
            if kind == b"VP8X" && flags.is_none() && !body.is_empty() {
                flags = Some(out.len() + 8);
            }
            let whole = body.len() == len;
            let frame = if whole && kind == b"ANMF" { webp_frame(body) } else { None };
            let kept = frame.as_deref().unwrap_or(body);
            out.extend_from_slice(kind);
            out.extend_from_slice(&(if whole { kept.len() } else { len } as u32).to_le_bytes());
            out.extend_from_slice(kept);
            if !whole {
                missing = len - body.len() + len % 2;
            } else if kept.len() % 2 == 1 {
                out.push(0);
            }
        }
        at = end.saturating_add(len % 2);
    }
    if let Some(flags) = flags {
        let told = out[flags] & WEBP_EXIF_FLAG != 0;
        out[flags] &= !(WEBP_EXIF_FLAG | WEBP_XMP_FLAG);
        if let Some(exif) = exif.flatten().filter(|_| told && missing == 0) {
            out[flags] |= WEBP_EXIF_FLAG;
            out.extend_from_slice(b"EXIF");
            out.extend_from_slice(&(exif.len() as u32).to_le_bytes());
            out.extend_from_slice(&exif);
        }
    }
    let size = (out.len() - 8 + missing) as u32;
    out[4..8].copy_from_slice(&size.to_le_bytes());
    out
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    pub(crate) const NOTE: &[u8] = b"LEFTOVER-BIT";

    pub(crate) struct Sample {
        pub name: &'static str,
        pub mime: &'static str,
        pub sent: Vec<u8>,
        pub kept: Vec<u8>,
    }

    pub(crate) fn noted(b: &[u8]) -> bool {
        b.windows(NOTE.len()).any(|w| w == NOTE)
    }

    fn exif(turn: u8, big: bool) -> Vec<u8> {
        let mut out = if big { b"MM\0*\0\0\0\x08\0\x02\x01\x0e\0\x02\0\0\0\x0c\0\0\0&\x01\x12\0\x03\0\0\0\x01\0".to_vec() } else { b"II*\0\x08\0\0\0\x02\0\x0e\x01\x02\0\x0c\0\0\0&\0\0\0\x12\x01\x03\0\x01\0\0\0".to_vec() };
        out.extend_from_slice(&[turn, 0, 0]);
        out.resize(38, 0);
        out.extend_from_slice(NOTE);
        out
    }

    pub(crate) fn sized_exif(dpi: u32) -> Vec<u8> {
        let mut out = b"II*\0\x08\0\0\0\x05\0".to_vec();
        for (tag, kind, count, value) in [(0x10eu16, 2u16, 12u32, 90u32), (0x11a, 5, 1, 74), (0x11b, 5, 1, 82), (0x128, 3, 1, 2), (0x8769, 4, 1, 102)] {
            out.extend_from_slice(&tag.to_le_bytes());
            out.extend_from_slice(&kind.to_le_bytes());
            out.extend_from_slice(&count.to_le_bytes());
            out.extend_from_slice(&value.to_le_bytes());
        }
        for n in [0, dpi, 1, dpi, 1] {
            out.extend_from_slice(&n.to_le_bytes());
        }
        out.extend_from_slice(NOTE);
        out.extend_from_slice(b"\x02\0\x02\xa0\x03\0\x01\0\0\0\x3c\0\0\0\x03\xa0\x04\0\x01\0\0\0\x28\0\0\0\0\0\0\0");
        out
    }

    pub(crate) fn turned(turn: u8) -> Vec<u8> {
        let mut out = b"II*\0\x08\0\0\0\x01\0\x12\x01\x03\0\x01\0\0\0".to_vec();
        out.extend_from_slice(&[turn, 0, 0, 0, 0, 0, 0, 0]);
        out
    }

    fn joined(parts: &[&[u8]]) -> Vec<u8> {
        parts.concat()
    }

    fn part(kind: u8, body: &[u8]) -> Vec<u8> {
        let mut out = Vec::new();
        segment(&mut out, kind, body);
        out
    }

    fn jpegs() -> (Vec<u8>, Vec<u8>, Vec<u8>) {
        let start = joined(&[&[0xff, 0xd8], &part(0xe0, b"JFIF\0\x01\x01\0\0\x01\0\x01\0\0")]);
        let rest = joined(&[
            &part(0xe2, b"ICC_PROFILE\0\x01\x01colours"),
            &part(0xee, b"Adobe\0d\0\0\0\0\x01"),
            &part(0xdb, &[1; 65]),
            &part(0xc0, &[8, 0, 8, 0, 8, 1, 1, 0x11, 0]),
            &part(0xda, &[1, 1, 0, 0, 63, 0]),
            &[1, 2, 0xff, 0, 3, 0xff, 0xd0, 4, 0xff, 0xff, 0, 5],
            &part(0xc4, &[2; 20]),
            &part(0xda, &[1, 1, 0, 1, 63, 0]),
            &[6, 7, 0xff, 0, 8],
        ]);
        (start, rest, vec![0xff, 0xd9])
    }

    fn noted_jpeg(exif: &[u8], kept: &[u8]) -> (Vec<u8>, Vec<u8>) {
        let (start, rest, end) = jpegs();
        let thumb = joined(&[b"JFIF\0\x01\x01\0\0\x01\0\x01\x02\x02", NOTE]);
        let sent = joined(&[
            &[0xff, 0xd8],
            &part(0xe0, &thumb),
            &part(0xe0, &joined(&[b"JFXX\0\x10", NOTE])),
            &part(0xe1, &joined(&[b"Exif\0\0", exif])),
            &part(0xe1, &joined(&[b"http://ns.adobe.com/xap/1.0/\0", NOTE])),
            &part(0xe1, &joined(&[b"Exif\0\0", &super::tests::exif(3, false)])),
            &part(0xe2, &joined(&[b"MPF\0", NOTE])),
            &part(0xed, &joined(&[b"Photoshop 3.0\0", NOTE])),
            &part(0xeb, NOTE),
            &part(0xfe, NOTE),
            NOTE,
            &[0xff],
            &rest,
            &end,
            NOTE,
            &start,
        ]);
        let mark = if kept.is_empty() { Vec::new() } else { part(0xe1, &joined(&[b"Exif\0\0", kept])) };
        (sent, joined(&[&start, &mark, &rest, &end]))
    }

    fn piece(kind: &[u8; 4], body: &[u8]) -> Vec<u8> {
        let mut out = Vec::new();
        png_chunk(&mut out, kind, body);
        out
    }

    fn noted_png(notes: &[Vec<u8>], kept: &[Vec<u8>]) -> (Vec<u8>, Vec<u8>) {
        let head = joined(&[b"\x89PNG\r\n\x1a\n", &piece(b"IHDR", &[0, 0, 0, 8, 0, 0, 0, 8, 8, 3, 0, 0, 0])]);
        let colours = joined(&[&piece(b"iCCP", b"p\0\0colours"), &piece(b"pHYs", &[0, 0, 0, 1, 0, 0, 0, 1, 1]), &piece(b"acTL", &[0, 0, 0, 1, 0, 0, 0, 0]), &piece(b"PLTE", &[1, 2, 3]), &piece(b"tRNS", &[9])]);
        let drawn = joined(&[&piece(b"fcTL", &[0; 26]), &piece(b"IDAT", b"first"), &piece(b"IDAT", b"second"), &piece(b"fdAT", b"\0\0\0\x01more")]);
        let end = piece(b"IEND", b"");
        let extra = joined(&[
            &piece(b"tEXt", &joined(&[b"Comment\0", NOTE])),
            &piece(b"zTXt", &joined(&[b"Raw profile type iptc\0\0", NOTE])),
            &piece(b"tIME", &[7, 234, 1, 1, 1, 1, 1]),
            &piece(b"prVt", NOTE),
        ]);
        let late = joined(&[&piece(b"eXIf", &exif(5, true)), &piece(b"tEXt", &joined(&[b"Comment\0", NOTE]))]);
        let sent = joined(&[&head, &notes.concat(), &extra, &colours, &drawn, &late, &end, NOTE]);
        (sent, joined(&[&head, &kept.concat(), &colours, &drawn, &end]))
    }

    fn xmp(turn: u8) -> Vec<u8> {
        joined(&[b"<rdf:Description tiff:Orientation=\"", &[b'0' + turn], b"\">", NOTE, b"</rdf:Description>"])
    }

    fn only_xmp(turn: u8) -> Vec<u8> {
        let text = format!("<x:xmpmeta xmlns:x=\"adobe:ns:meta/\"><rdf:RDF xmlns:rdf=\"http://www.w3.org/1999/02/22-rdf-syntax-ns#\"><rdf:Description rdf:about=\"\" xmlns:tiff=\"http://ns.adobe.com/tiff/1.0/\" tiff:Orientation=\"{turn}\"/></rdf:RDF></x:xmpmeta>");
        piece(b"iTXt", &joined(&[b"XML:com.adobe.xmp\0\0\0\0\0", text.as_bytes()]))
    }

    fn deflated(b: &[u8]) -> Vec<u8> {
        let mut out = Vec::new();
        flate2::read::ZlibEncoder::new(b, flate2::Compression::fast()).read_to_end(&mut out).unwrap();
        out
    }

    fn raw_exif(turn: u8) -> Vec<u8> {
        let raw = joined(&[b"Exif\0\0", &exif(turn, true)]);
        let hex: String = raw.iter().enumerate().map(|(i, x)| format!("{x:02x}{}", if i % 36 == 35 { "\n" } else { "" })).collect();
        format!("\nexif\n{:8}\n{hex}\n", raw.len()).into_bytes()
    }

    fn gifs() -> (Vec<u8>, Vec<u8>) {
        let head = joined(&[b"GIF89a\x02\0\x02\0\x80\0\0", &[1, 2, 3, 4, 5, 6]]);
        let looped = b"\x21\xff\x0bNETSCAPE2.0\x03\x01\0\0\0";
        let colours = b"\x21\xff\x0bICCRGBG1012\x03abc\0";
        let first = b"\x21\xf9\x04\x04\x0a\0\0\0\x2c\0\0\0\0\x02\0\x02\0\0\x02\x02\x4c\x01\0";
        let second = joined(&[b"\x21\xf9\x04\x04\x0a\0\0\0\x2c\0\0\0\0\x02\0\x02\0\x80", &[6, 5, 4, 3, 2, 1], b"\x02\x02\x4c\x01\0"]);
        let note = joined(&[&[0x21, 0xfe, 12], NOTE, &[0]]);
        let app = joined(&[b"\x21\xff\x0bXMP DataXMP\x0c", NOTE, &[0]]);
        let text = joined(&[b"\x21\x01\x0c", NOTE, b"\x0c", NOTE, &[0]]);
        let sent = joined(&[&head, &note, looped, &app, colours, first, &[0], &text, &second, &note, &[0x3b], NOTE]);
        (sent, joined(&[&head, looped, colours, first, &[0], &second, &[0x3b]]))
    }

    fn riff(parts: &[Vec<u8>]) -> Vec<u8> {
        let body = parts.concat();
        joined(&[b"RIFF", &(body.len() as u32 + 4).to_le_bytes(), b"WEBP", &body])
    }

    fn bit(kind: &[u8; 4], body: &[u8]) -> Vec<u8> {
        joined(&[kind, &(body.len() as u32).to_le_bytes(), body, &[0u8][..body.len() % 2]])
    }

    fn noted_webp(turn: u8, prefix: &[u8]) -> (Vec<u8>, Vec<u8>) {
        let head = |flags: u8| bit(b"VP8X", &[flags, 0, 0, 0, 7, 0, 0, 7, 0, 0]);
        let place = [0u8; 16];
        let drawn = [bit(b"ALPH", b"see"), bit(b"VP8 ", b"moving")].concat();
        let (icc, anim, still) = (bit(b"ICCP", b"colours"), bit(b"ANIM", &[0; 6]), bit(b"VP8L", b"still"));
        let sent = riff(&[
            head(0x3e),
            icc.clone(),
            anim.clone(),
            bit(b"ANMF", &joined(&[&place, &drawn, &bit(b"NOTE", NOTE)])),
            still.clone(),
            bit(b"EXIF", &joined(&[prefix, &exif(turn, false)])),
            bit(b"EXIF", &exif(3, false)),
            bit(b"XMP ", NOTE),
            bit(b"NOTE", NOTE),
        ]);
        let mark = if turn == 1 { Vec::new() } else { bit(b"EXIF", &joined(&[prefix, &turned(turn)])) };
        let kept = riff(&[head(if turn == 1 { 0x32 } else { 0x3a }), icc, anim, bit(b"ANMF", &joined(&[&place, &drawn])), still, mark]);
        (joined(&[&sent, NOTE]), kept)
    }

    pub(crate) fn samples() -> Vec<Sample> {
        let mut out = Vec::new();
        let mut add = |name, mime, (sent, kept)| out.push(Sample { name, mime, sent, kept });
        add("jpeg", "image/jpeg", noted_jpeg(&exif(1, false), b""));
        add("turned jpeg", "image/jpeg", noted_jpeg(&exif(6, true), &turned(6)));
        add("png", "image/png", noted_png(&[piece(b"eXIf", &exif(1, true))], &[]));
        add("turned png", "image/png", noted_png(&[piece(b"eXIf", &exif(8, true))], &[piece(b"eXIf", &turned(8))]));
        add("gif", "image/gif", gifs());
        add("webp", "image/webp", noted_webp(1, b""));
        add("turned webp", "image/webp", noted_webp(6, b""));
        add("turned webp with a prefix", "image/webp", noted_webp(6, b"Exif\0\0"));
        out
    }

    #[test]
    fn a_picture_keeps_only_what_is_drawn() {
        for s in samples() {
            assert!(noted(&s.sent), "{}", s.name);
            let got = clean(&s.sent, s.mime);
            assert!(!noted(&got), "{}", s.name);
            assert_eq!(got, s.kept, "{}", s.name);
            assert_eq!(clean(&got, s.mime), got, "{}", s.name);
        }
    }

    #[test]
    fn every_turn_is_kept() {
        for turn in 2..=8 {
            for big in [false, true] {
                assert_eq!(bare_exif(&exif(turn, big)), Some(turned(turn)));
            }
        }
        for turn in [0, 1, 9] {
            assert_eq!(bare_exif(&exif(turn, false)), None);
        }
    }

    #[test]
    fn a_size_the_browser_draws_at_is_kept() {
        let kept = bare_exif(&sized_exif(144)).unwrap();
        assert!(!noted(&kept));
        let tiff = Tiff::open(&kept).unwrap();
        assert_eq!((tiff.turn(), tiff.drawn_size()), (Some(1), Some([144, 1, 144, 1, 60, 40])));
        assert_eq!(bare_exif(&kept).unwrap(), kept);
        assert_eq!(bare_exif(&sized_exif(72)), None);
    }

    #[test]
    fn a_png_turned_by_its_text_stays_turned() {
        let plain = |turn| piece(b"iTXt", &joined(&[b"XML:com.adobe.xmp\0\0\0\0\0", &xmp(turn)]));
        let packed = piece(b"iTXt", &joined(&[b"XML:com.adobe.xmp\0\x01\0\0\0", &deflated(&xmp(6))]));
        let raw = piece(b"tEXt", &joined(&[b"Raw profile type exif\0", &raw_exif(6)]));
        let raw_packed = piece(b"zTXt", &joined(&[b"Raw profile type exif\0\0", &deflated(&raw_exif(6))]));
        for note in [plain(6), packed, raw, raw_packed] {
            let (sent, kept) = noted_png(&[note], &[only_xmp(6)]);
            assert_eq!(png(&sent), kept);
            assert_eq!(png(&kept), kept);
        }
        let turn = |n| piece(b"eXIf", &exif(n, false));
        for (notes, left) in [
            (vec![plain(1)], vec![]),
            (vec![plain(6), turn(6)], vec![piece(b"eXIf", &turned(6))]),
            (vec![turn(6), plain(1)], vec![piece(b"eXIf", &turned(6)), only_xmp(1)]),
            (vec![plain(3), plain(6)], vec![only_xmp(3)]),
        ] {
            let (sent, kept) = noted_png(&notes, &left);
            assert_eq!(png(&sent), kept);
        }
    }

    fn raw_packed(text: &[u8]) -> Vec<u8> {
        piece(b"zTXt", &joined(&[b"Raw profile type exif\0\0", text]))
    }

    #[test]
    fn the_notes_of_a_png_are_read_once() {
        let head = piece(b"IHDR", &[0, 0, 0, 8, 0, 0, 0, 8, 8, 3, 0, 0, 0]);
        let (sent, kept) = noted_png(&[head.clone(), piece(b"eXIf", &exif(6, false)), only_xmp(3)], &[piece(b"eXIf", &turned(6)), only_xmp(3), head]);
        assert_eq!(png(&sent), kept);
        assert_eq!(png(&kept), kept);
    }

    #[test]
    fn the_packed_notes_of_a_png_share_one_budget() {
        let turn = raw_packed(&deflated(&raw_exif(6)));
        let half = raw_packed(&deflated(&vec![b' '; MAX_TEXT as usize / 2]));
        let mut broken = deflated(&vec![b' '; MAX_TEXT as usize]);
        *broken.last_mut().unwrap() ^= 1;
        let broken = raw_packed(&broken);
        let small = raw_packed(&deflated(b"small"));
        let plain = piece(b"tEXt", &joined(&[b"Raw profile type exif\0", &raw_exif(6)]));
        for (notes, left) in [
            (vec![half.clone(), turn.clone()], vec![only_xmp(6)]),
            (vec![small.clone(), small, turn.clone()], vec![only_xmp(6)]),
            (vec![half.clone(), half.clone(), turn.clone()], vec![]),
            (vec![broken, turn], vec![]),
            (vec![half.clone(), half, plain], vec![only_xmp(6)]),
        ] {
            let (sent, kept) = noted_png(&notes, &left);
            assert_eq!(png(&sent), kept);
        }
    }

    #[test]
    fn a_picture_cut_short_or_damaged_never_keeps_a_note() {
        for s in samples() {
            for len in 12..s.sent.len() {
                let got = clean(&s.sent[..len], s.mime);
                assert!(got.len() <= len + 32 && !noted(&got), "{} at {len}", s.name);
            }
            for at in 12..s.sent.len() {
                for flip in [0x01, 0x80, 0xff] {
                    let mut sent = s.sent.clone();
                    sent[at] ^= flip;
                    clean(&sent, s.mime);
                }
            }
        }
        let (start, rest, _) = jpegs();
        let cut = joined(&[&start, &rest]);
        assert_eq!(jpeg(&cut), cut);
        let (_, whole) = noted_webp(1, b"");
        let cut = &whole[..whole.len() - 4];
        assert_eq!(webp(cut), cut);
    }

    pub(crate) fn moving() -> Vec<(&'static str, Vec<u8>)> {
        let riff = |parts: &[u8]| joined(&[b"RIFF", &(parts.len() as u32 + 4).to_le_bytes(), b"WEBP", parts]);
        let part = |kind: &[u8], body: &[u8]| joined(&[kind, &(body.len() as u32).to_le_bytes(), body, &[0][..body.len() % 2]]);
        let frame = part(b"ANMF", &joined(&[&[0; 16], &part(b"VP8 ", &[7; 30])]));
        let webp = riff(&joined(&[&part(b"VP8X", &[2, 0, 0, 0, 9, 0, 0, 9, 0, 0]), &part(b"ANIM", &[0; 6]), &frame, &frame, &frame]));
        let picture = [0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0x80, 1, 2, 3, 4, 5, 6, 2, 3, 0x3b, 0x2c, 0x21, 0];
        let gif = joined(&[b"GIF89a\x01\0\x01\0\x80\0\0", &[9; 6], b"\x21\xff\x0bNETSCAPE2.0\x03\x01\0\0\0", &picture, b"\x21\xf9\x04\0\x05\0\0\0", &picture, b"\x3b"]);
        let png = joined(&[
            b"\x89PNG\r\n\x1a\n",
            &piece(b"IHDR", &[0, 0, 0, 1, 0, 0, 0, 1, 8, 0, 0, 0, 0]),
            &piece(b"acTL", &[0, 0, 0, 2, 0, 0, 0, 0]),
            &piece(b"IDAT", &[1; 20]),
            &piece(b"fcTL", &[2; 26]),
            &piece(b"fdAT", &[3; 20]),
            &piece(b"IEND", b""),
        ]);
        vec![("image/webp", webp), ("image/gif", gif), ("image/png", png)]
    }

    #[test]
    fn an_animation_cut_short_is_told_from_a_whole_one() {
        for (mime, whole) in moving() {
            assert!(!is_cut(&whole, mime), "{mime}");
            for extra in [&b"\n"[..], &[0; 7], &[0; 100], &[0xff; 9], b"<!-- a page after the picture -->", &whole[..whole.len() - 3]] {
                assert!(!is_cut(&joined(&[&whole, extra]), mime), "{mime} with {} bytes after it", extra.len());
            }
            let kept: Vec<usize> = (12..whole.len()).filter(|&len| !is_cut(&whole[..len], mime)).collect();
            let between_parts: &[usize] = match mime {
                "image/webp" => &[],
                "image/gif" => &[19, 38, 60, 68, 90],
                _ => &[33, 53, 85, 123, 155, 163, 164, 165, 166],
            };
            assert_eq!(kept, between_parts, "{mime}");
        }
        for s in samples() {
            assert!(!is_cut(&s.sent, s.mime), "{}", s.name);
            assert!(!is_cut(&s.kept, s.mime), "{}", s.name);
        }
    }

    #[test]
    fn a_whole_webp_whose_header_says_a_little_too_much_is_kept_with_the_right_length() {
        let part = |kind: &[u8], body: &[u8]| joined(&[kind, &(body.len() as u32).to_le_bytes(), body, &[0][..body.len() % 2]]);
        let riff = |parts: &[u8]| joined(&[b"RIFF", &(parts.len() as u32 + 4).to_le_bytes(), b"WEBP", parts]);
        let frame = part(b"ANMF", &joined(&[&[0; 16], &part(b"VP8 ", &[7; 30])]));
        let moving = riff(&joined(&[&part(b"VP8X", &[2, 0, 0, 0, 9, 0, 0, 9, 0, 0]), &part(b"ANIM", &[0; 6]), &frame, &frame]));
        for whole in [moving, riff(&part(b"VP8 ", &[7; 31]))] {
            for over in [1, 8] {
                let mut sent = whole.clone();
                sent[4..8].copy_from_slice(&((whole.len() - 8 + over) as u32).to_le_bytes());
                assert!(!is_cut(&sent, "image/webp"), "{over} too many");
                assert_eq!(clean(&sent, "image/webp"), whole, "{over} too many");
            }
        }
    }

    #[test]
    fn a_header_that_says_too_much_never_hides_a_cut() {
        let part = |kind: &[u8], body: &[u8]| joined(&[kind, &(body.len() as u32).to_le_bytes(), body, &[0][..body.len() % 2]]);
        let picture = part(b"VP8 ", &[7; 30]);
        let odd = part(b"VP8L", &[7; 31]);
        let head = part(b"VP8X", &[2, 0, 0, 0, 9, 0, 0, 9, 0, 0]);
        let frame = part(b"ANMF", &joined(&[&[0; 16], &picture]));
        let odd_frame = part(b"ANMF", &[0; 47]);
        let exif = part(b"EXIF", &[1; 26]);
        let file = |parts: &[&[u8]]| joined(&[b"RIFF\0\0\0\0WEBP", &joined(parts)]);
        let told = |bytes: &[u8], size: usize| joined(&[b"RIFF", &(size as u32).to_le_bytes(), &bytes[8..]]);
        let says = |bytes: &[u8], over: usize| cut_webp(&told(bytes, bytes.len() - 8 + over));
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
                    assert_eq!(cut_webp(&told(&whole[..len], whole.len() - 8 + over)), !only_the_pad, "{len} of {}, {over} too many", whole.len());
                }
            }
            for left in 1..8 {
                assert!(says(&joined(&[&whole, &b"ANMF\x18\0\0"[..left]]), 1), "{left} bytes of the next part");
            }
        }
        for unpictured in [file(&[]), file(&[&head]), file(&[&head, &part(b"ALPH", &[7; 10])]), file(&[&exif])] {
            assert!(says(&unpictured, 1));
        }
        let unpadded = |over: usize| told(&file(&[&odd])[..12 + 8 + 31], 12 + 31 + over);
        assert_eq!(clean(&unpadded(1), "image/webp"), told(&file(&[&odd]), 12 + 32));
    }
}
