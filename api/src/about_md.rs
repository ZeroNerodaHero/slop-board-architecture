use std::cell::{OnceCell, RefCell};

use unicode_properties::{GeneralCategoryGroup, UnicodeGeneralCategory};

use crate::about_files::{cut_to, http_url, list_start, sanitized, Cleaned, PAGE_HTML_MAX, SIZES, TEXT_HTML_LEAST};

pub(crate) fn render_page<'a>(texts: impl Iterator<Item = &'a str>) -> Vec<Cleaned> {
    let mut page: Vec<Cleaned> = texts.map(|md| sanitized(&to_html(md))).collect();
    let sizes: Vec<usize> = page.iter().map(bytes_of).collect();
    if sizes.iter().sum::<usize>() <= PAGE_HTML_MAX {
        return page;
    }
    let most = most_of(sizes);
    for text in page.iter_mut().filter(|text| bytes_of(text) > most) {
        let part = cut_to(std::mem::take(&mut text.html), most);
        text.html = part.html;
        text.cut |= part.cut;
    }
    page
}

fn bytes_of(text: &Cleaned) -> usize {
    text.html.len() - if text.cut { '…'.len_utf8() } else { 0 }
}

fn most_of(mut sizes: Vec<usize>) -> usize {
    sizes.sort_unstable();
    let mut room = PAGE_HTML_MAX;
    for (at, size) in sizes.iter().enumerate() {
        let even = room / (sizes.len() - at);
        if *size > even {
            return even.max(TEXT_HTML_LEAST);
        }
        room -= size;
    }
    PAGE_HTML_MAX
}

enum Open {
    None,
    Para(Vec<String>),
    List(&'static str, u16, Vec<String>),
    Quote(Vec<String>),
}

fn close(open: &mut Open, out: &mut String) {
    match std::mem::replace(open, Open::None) {
        Open::None => {}
        Open::Para(lines) => {
            out.push_str("<p>");
            out.push_str(&lines.join("<br>"));
            out.push_str("</p>");
        }
        Open::List(tag, from, items) => {
            out.push('<');
            out.push_str(tag);
            if from != 1 {
                out.push_str(&format!(" start=\"{from}\""));
            }
            out.push('>');
            for item in items {
                out.push_str("<li>");
                out.push_str(&item);
                out.push_str("</li>");
            }
            out.push_str("</");
            out.push_str(tag);
            out.push('>');
        }
        Open::Quote(lines) => {
            out.push_str("<blockquote>");
            out.push_str(&lines.join("<br>"));
            out.push_str("</blockquote>");
        }
    }
}

pub(crate) fn to_html(md: &str) -> String {
    let text = md.replace("\r\n", "\n").replace('\r', "\n");
    let mut out = String::new();
    let mut open = Open::None;
    for raw in text.split('\n') {
        let line = raw.trim();
        if line.is_empty() {
            close(&mut open, &mut out);
            continue;
        }
        let marked = if line.contains(['\u{2028}', '\u{2029}']) { "" } else { line };
        if let Some((tag, rest)) = heading(marked) {
            close(&mut open, &mut out);
            out.push('<');
            out.push_str(tag);
            out.push('>');
            out.push_str(&inline(rest, true));
            out.push_str("</");
            out.push_str(tag);
            out.push('>');
            continue;
        }
        if let Some(rest) = quoted(marked) {
            if !matches!(open, Open::Quote(_)) {
                close(&mut open, &mut out);
                open = Open::Quote(Vec::new());
            }
            if let Open::Quote(lines) = &mut open {
                lines.push(inline(rest, true));
            }
            continue;
        }
        if let Some((tag, from, rest)) = item(marked) {
            let same = matches!(&open, Open::List(t, ..) if *t == tag);
            if !same {
                close(&mut open, &mut out);
                open = Open::List(tag, from, Vec::new());
            }
            if let Open::List(_, _, items) = &mut open {
                items.push(inline(rest, true));
            }
            continue;
        }
        if !matches!(open, Open::Para(_)) {
            close(&mut open, &mut out);
            open = Open::Para(Vec::new());
        }
        if let Open::Para(lines) = &mut open {
            lines.push(inline(line, true));
        }
    }
    close(&mut open, &mut out);
    out
}

fn heading(line: &str) -> Option<(&'static str, &str)> {
    let hashes = line.bytes().take_while(|b| *b == b'#').count();
    if hashes == 0 || hashes > 6 {
        return None;
    }
    let rest = &line[hashes..];
    if !rest.starts_with(' ') {
        return None;
    }
    let rest = rest.trim();
    if rest.is_empty() {
        return None;
    }
    Some((if hashes <= 2 { "h2" } else { "h3" }, rest))
}

fn quoted(line: &str) -> Option<&str> {
    let rest = line.strip_prefix('>')?;
    let rest = rest.strip_prefix(' ').unwrap_or(rest).trim();
    (!rest.is_empty()).then_some(rest)
}

fn item(line: &str) -> Option<(&'static str, u16, &str)> {
    for mark in ["- ", "* ", "+ "] {
        if let Some(rest) = line.strip_prefix(mark) {
            let rest = rest.trim();
            return (!rest.is_empty()).then_some(("ul", 1, rest));
        }
    }
    let digits = line.bytes().take_while(|b| b.is_ascii_digit()).count();
    let from = list_start(&line[..digits])?;
    let rest = &line[digits..];
    let rest = rest.strip_prefix(". ").or_else(|| rest.strip_prefix(") "))?.trim();
    (!rest.is_empty()).then_some(("ol", from, rest))
}

fn push_escaped(out: &mut String, c: char) {
    match c {
        '&' => out.push_str("&amp;"),
        '<' => out.push_str("&lt;"),
        '>' => out.push_str("&gt;"),
        '"' => out.push_str("&quot;"),
        _ => out.push(c),
    }
}

fn push_href(out: &mut String, href: &str) {
    for c in href.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '"' => out.push_str("&quot;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            _ => out.push(c),
        }
    }
}

const PUNCT: &str = "\\`*_{}[]()#+-.!~>|<&\"'";

const DEPTH_MAX: usize = 32;
const PAIRS_MAX: usize = 4;
const LINK_MAX: usize = 500;
const LINK_BYTES_MAX: usize = 2000;
const NONE: u32 = u32::MAX;

type Spots = Vec<u32>;

fn spots(s: &str, mut step: impl FnMut(&[u8], usize, &[u32]) -> u32) -> Spots {
    let bytes = s.as_bytes();
    let mut out = vec![NONE; bytes.len() + 2];
    for i in (0..bytes.len()).rev() {
        worked();
        out[i] = step(bytes, i, &out);
    }
    out
}

fn mark_spots(s: &str, mark: &str) -> Spots {
    let mark = mark.as_bytes();
    spots(s, |bytes, i, next| {
        if bytes[i] == b'\\' {
            next[i + 2]
        } else if !bytes[i..].starts_with(mark) {
            next[i + 1]
        } else if mark.len() == 1 && bytes[i + 1..].starts_with(mark) {
            next[i + 2]
        } else {
            i as u32
        }
    })
}

fn brace_spots(s: &str) -> Spots {
    spots(s, |bytes, i, next| match bytes[i] {
        b'\\' => next[i + 2],
        b'}' => i as u32,
        b'{' if next[i + 1] == NONE => NONE,
        b'{' => next[next[i + 1] as usize + 1],
        _ => next[i + 1],
    })
}

fn pair_spots(s: &str) -> Spots {
    spots(s, |bytes, i, next| match bytes[i] {
        b')' => i as u32,
        0..=b' ' => NONE,
        b'(' if next[i + 1] == NONE => NONE,
        b'(' => next[next[i + 1] as usize + 1],
        _ => next[i + 1],
    })
}

pub(crate) struct LinkEnds {
    first: Spots,
    pair: OnceCell<Spots>,
}

impl LinkEnds {
    pub(crate) fn new(s: &str) -> Self {
        LinkEnds {
            first: spots(s, |bytes, i, next| if bytes[i] == b')' { i as u32 } else { next[i + 1] }),
            pair: OnceCell::new(),
        }
    }

    pub(crate) fn of(&self, s: &str, from: usize) -> Option<usize> {
        self.within(s, from, s.len())
    }

    fn within(&self, s: &str, from: usize, to: usize) -> Option<usize> {
        let first = at(&self.first, from).filter(|end| *end < to)?;
        let mut end = first;
        for _ in s[from..first].matches('(') {
            worked();
            match at(self.pair.get_or_init(|| pair_spots(s)), end + 1).filter(|end| *end < to) {
                Some(next) => end = next,
                None => return Some(first),
            }
        }
        Some(end)
    }
}

fn star_spots(s: &str, strong: bool) -> Spots {
    let want = if strong { 2 } else { 1 };
    spots(s, |bytes, i, next| match bytes[i] {
        b'\\' => next[i + 2],
        b'*' => match star_run(s, i) {
            3 => (i as u32) << 2 | 2,
            n if n == want => (i as u32) << 2,
            n if next[i + n] == NONE => NONE,
            n => next[i + n] ^ 1,
        },
        _ => next[i + 1],
    })
}

struct Scan<'a> {
    s: &'a str,
    links: bool,
    depth: usize,
    line: &'a Line<'a>,
    base: usize,
    outer: Option<(&'a Scan<'a>, usize)>,
    signs: OnceCell<(usize, usize)>,
    counts: RefCell<Option<Counts>>,
    word: Option<usize>,
    sign: usize,
}

#[derive(Default)]
struct Line<'a> {
    s: &'a str,
    signs: OnceCell<Vec<Spot>>,
    marks: [OnceCell<Spots>; 4],
    stars: [OnceCell<Spots>; 2],
    brace: OnceCell<Spots>,
    ends: OnceCell<LinkEnds>,
    addresses: OnceCell<Spots>,
    word_ends: OnceCell<Spots>,
}

impl<'a> Line<'a> {
    fn new(s: &'a str) -> Self {
        Line { s, ..Default::default() }
    }

    fn target_end(&self, from: usize, to: usize) -> Option<usize> {
        at(self.addresses.get_or_init(|| address_spots(self.s)), from).filter(|sign| *sign < to)?;
        self.ends.get_or_init(|| LinkEnds::new(self.s)).within(self.s, from, to)
    }
}

const PAIRS: [(char, &str); 19] = [
    ('(', ")"),
    ('[', "]"),
    ('{', "}"),
    ('„', "“”"),
    ('‚', "‘’"),
    ('«', "»"),
    ('»', "«"),
    ('‹', "›"),
    ('›', "‹"),
    ('“', "”"),
    ('‘', "’"),
    ('「', "」"),
    ('『', "』"),
    ('【', "】"),
    ('《', "》"),
    ('〈', "〉"),
    ('（', "）"),
    ('［', "］"),
    ('｛', "｝"),
];
const BALANCED: std::ops::Range<usize> = 5..9;

#[derive(Clone, Copy)]
enum Sign {
    Open(usize),
    OpenQuote(usize),
    Close(usize),
    EitherQuote(usize, usize),
    CloseQuote(u32),
    End,
}

impl Sign {
    fn closes(self) -> u32 {
        match self {
            Sign::Close(kind) | Sign::EitherQuote(kind, _) => 1 << kind,
            Sign::CloseQuote(kinds) => kinds,
            _ => 0,
        }
    }
}

fn sign_of(c: char) -> Option<Sign> {
    Some(match c {
        '(' => Sign::Open(0),
        '[' => Sign::Open(1),
        '{' => Sign::Open(2),
        ')' => Sign::Close(0),
        ']' => Sign::Close(1),
        '}' => Sign::Close(2),
        '“' => Sign::EitherQuote(3, 9),
        '‘' => Sign::EitherQuote(4, 10),
        '»' => Sign::EitherQuote(5, 6),
        '«' => Sign::EitherQuote(6, 5),
        '›' => Sign::EitherQuote(7, 8),
        '‹' => Sign::EitherQuote(8, 7),
        '„' => Sign::OpenQuote(3),
        '‚' => Sign::OpenQuote(4),
        '「' => Sign::OpenQuote(11),
        '『' => Sign::OpenQuote(12),
        '【' => Sign::OpenQuote(13),
        '《' => Sign::OpenQuote(14),
        '〈' => Sign::OpenQuote(15),
        '（' => Sign::OpenQuote(16),
        '［' => Sign::OpenQuote(17),
        '｛' => Sign::OpenQuote(18),
        '”' => Sign::CloseQuote(1 << 3 | 1 << 9),
        '’' => Sign::CloseQuote(1 << 4 | 1 << 10),
        '」' => Sign::CloseQuote(1 << 11),
        '』' => Sign::CloseQuote(1 << 12),
        '】' => Sign::CloseQuote(1 << 13),
        '》' => Sign::CloseQuote(1 << 14),
        '〉' => Sign::CloseQuote(1 << 15),
        '）' => Sign::CloseQuote(1 << 16),
        '］' => Sign::CloseQuote(1 << 17),
        '｝' => Sign::CloseQuote(1 << 18),
        '…' | '。' | '、' | '，' | '．' | '！' | '？' | '：' | '；' => Sign::End,
        _ => return None,
    })
}

struct Spot {
    at: usize,
    nth: usize,
    sign: Sign,
    behind: bool,
    before: bool,
}

fn signs_of(s: &str) -> Vec<Spot> {
    let near = |c: Option<char>| c.is_some_and(|c| !c.is_whitespace());
    let mut out = Vec::new();
    let mut last = None;
    for (nth, (at, c)) in s.char_indices().enumerate() {
        worked();
        if let Some(sign) = sign_of(c) {
            out.push(Spot { at, nth, sign, behind: near(last), before: near(s[at + c.len_utf8()..].chars().next()) });
        }
        last = Some(c);
    }
    out
}

type Opened = [i32; PAIRS.len()];

struct Counts {
    now: Opened,
    next: usize,
    target: Option<(usize, Opened)>,
}

impl Counts {
    fn pass(&mut self, at: usize, spot: &Spot, end: usize) {
        let (opens, closes, typed) = match spot.sign {
            Sign::Open(kind) => (1 << kind, 0, true),
            Sign::OpenQuote(kind) | Sign::EitherQuote(_, kind) => (1 << kind, spot.sign.closes(), false),
            sign => (0, sign.closes(), matches!(sign, Sign::Close(_))),
        };
        each(opens, |kind| {
            if typed || (spot.before && at + PAIRS[kind].0.len_utf8() < end) {
                self.now[kind] = self.now[kind].saturating_add(1);
            }
        });
        if typed || (spot.behind && at > 0) {
            each(closes, |kind| {
                let least = if BALANCED.contains(&kind) { i32::MIN } else { 0 };
                self.now[kind] = self.now[kind].saturating_sub(1).max(least);
            });
        }
    }
}

fn each(mut kinds: u32, mut step: impl FnMut(usize)) {
    while kinds != 0 {
        step(kinds.trailing_zeros() as usize);
        kinds &= kinds - 1;
    }
}

fn at(spots: &[u32], i: usize) -> Option<usize> {
    (spots[i] != NONE).then_some(spots[i] as usize)
}

const MARKS: [&str; 4] = ["]", "__", "~~", "_"];

fn word_char(c: Option<char>) -> bool {
    c.is_some_and(|c| c.len_utf16() == 1 && matches!(c.general_category_group(), GeneralCategoryGroup::Letter | GeneralCategoryGroup::Number))
}

fn star_run(s: &str, i: usize) -> usize {
    s.as_bytes()[i..].iter().take(3).take_while(|b| **b == b'*').count()
}

fn size_head(s: &str) -> Option<&'static str> {
    SIZES.iter().copied().find(|size| s.strip_prefix(size).is_some_and(|rest| rest.starts_with('|')))
}

fn padded(inner: &str) -> bool {
    let first = inner.chars().next();
    let last = inner.chars().next_back();
    first.is_none_or(char::is_whitespace) || last.is_none_or(char::is_whitespace)
}

#[cfg(test)]
thread_local! {
    static WORK: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}

fn worked() {
    #[cfg(test)]
    WORK.with(|work| work.set(work.get() + 1));
}

fn word_stop(chars: impl Iterator<Item = char>, sized: impl Fn(usize) -> bool) -> usize {
    let mut chars = chars.peekable();
    let mut stop = 0;
    let mut slashed = false;
    while let Some(c) = chars.next() {
        worked();
        if c.is_whitespace() || matches!(c, '<' | '>' | '"') || (c == ']' && chars.peek() == Some(&'(')) || (c == '{' && !slashed && sized(stop)) {
            break;
        }
        slashed = c == '\\' && !slashed;
        stop += c.len_utf8();
    }
    stop
}

fn written(part: &str) -> usize {
    part.bytes().map(|b| usize::from(b.is_ascii_graphic()) + 3 * usize::from(b >= 0x80)).sum()
}

fn dots(part: &str) -> usize {
    if !part.starts_with(['.', '%']) || part.len() > "%2e%2e".len() {
        return 0;
    }
    let plain = part.to_ascii_lowercase().replace("%2e", ".");
    if matches!(plain.as_str(), "." | "..") { plain.len() } else { 0 }
}

fn never_a_link(address: &str) -> bool {
    let rest = address.trim_start_matches(|c| c != ':').trim_start_matches([':', '/', '\\']);
    let (host, path) = rest.split_at(rest.bytes().position(|b| b"/\\?#".contains(&b)).unwrap_or(rest.len()));
    if host.rfind('@').is_some_and(|at| !matches!(&host[..at], "" | ":")) {
        return true;
    }
    if written(path) <= LINK_MAX {
        return false;
    }
    let path = path.trim_end_matches(|c| c <= ' ');
    let (path, tail) = path.split_at(path.bytes().position(|b| b == b'?' || b == b'#').unwrap_or(path.len()));
    let mut size = written(tail);
    let mut gone = 0;
    for part in path.get(1..).unwrap_or_default().rsplit(['/', '\\']) {
        worked();
        match dots(part) {
            1 => {}
            2 => gone += 1,
            _ if gone > 0 => gone -= 1,
            _ => size += written(part) + 1,
        }
        if size > LINK_MAX {
            return true;
        }
    }
    false
}

fn address_spots(s: &str) -> Spots {
    let (mut close, mut space, mut colon, mut sign) = (s.len(), s.len(), s.len(), s.len());
    let mut semi = s.len();
    spots(s, |bytes, i, next| {
        match bytes[i] {
            b')' => close = i,
            b' ' => space = i,
            b':' => colon = i,
            b';' => semi = i,
            b'&' => sign = semi,
            _ => {}
        }
        let end = close.min(space);
        match bytes[i] {
            b' ' | b'\t' | b'\n' | b'\r' | b'\x0c' => next[i + 1],
            b'/' => i as u32,
            b')' | b'0'..=b'9' => NONE,
            _ => match (if colon > i { sign.min(colon + 1) } else { sign }) {
                least if least < end => least as u32,
                _ => NONE,
            },
        }
    })
}

fn word_ends(s: &str) -> Spots {
    let mut end = 0;
    let mut out = vec![end];
    for (i, b) in s.bytes().enumerate() {
        worked();
        if !b".,;:!?)'*_~".contains(&b) {
            end = i as u32 + 1;
        }
        out.push(end);
    }
    out
}

impl<'a> Scan<'a> {
    fn new(line: &'a Line<'a>, s: &'a str, links: bool, depth: usize) -> Self {
        Scan { s, links, depth, line, base: 0, outer: None, signs: OnceCell::new(), counts: RefCell::new(None), word: None, sign: 0 }
    }

    fn inner(&self, from: usize, to: usize, links: bool) -> String {
        self.inner_at(from, to, links, from)
    }

    fn inner_at(&self, from: usize, to: usize, links: bool, at: usize) -> String {
        let mut scan = Scan::new(self.line, &self.s[from..to], links, self.depth + 1);
        scan.base = self.base + from;
        scan.outer = Some((self, at));
        scan.html()
    }

    fn signs(&self) -> &'a [Spot] {
        let all = self.line.signs.get_or_init(|| signs_of(self.line.s));
        let (from, to) = *self.signs.get_or_init(|| {
            let place = |at: usize| all.partition_point(|spot| spot.at < at);
            (place(self.base), place(self.base + self.s.len()))
        });
        &all[from..to]
    }

    fn target_end(&self, from: usize) -> Option<usize> {
        self.line.target_end(self.base + from, self.base + self.s.len()).map(|end| end - self.base)
    }

    fn opened_at(&self, i: usize) -> Opened {
        let signs = self.signs();
        let mut counts = self.counts.borrow_mut();
        let counts = counts.get_or_insert_with(|| Counts { now: self.outer.map_or([0; PAIRS.len()], |(scan, at)| scan.opened_at(at)), next: 0, target: None });
        while let Some(spot) = signs.get(counts.next).filter(|spot| spot.at < self.base + i) {
            worked();
            let at = spot.at - self.base;
            if matches!(spot.sign, Sign::Open(0)) && at > 0 && self.s.as_bytes()[at - 1] == b']' && counts.target.is_none_or(|(close, _)| at > close) {
                counts.target = self.target_end(at + 1).map(|close| (close, counts.now));
            }
            match counts.target {
                Some((close, outside)) if at == close => counts.now = outside,
                _ => counts.pass(at, spot, self.s.len()),
            }
            counts.next += 1;
        }
        counts.now
    }

    fn opened_kinds(&self, i: usize) -> u32 {
        self.opened_at(i).iter().enumerate().filter(|(_, open)| **open > 0).map(|(kind, _)| 1 << kind).sum()
    }

    fn address_stop(&mut self, i: usize) -> usize {
        let (s, word) = (self.s, self.word_at(i));
        let mut sign = self.sign;
        let signs = self.signs();
        while signs.get(sign).is_some_and(|spot| spot.at < self.base + i) {
            sign += 1;
        }
        self.sign = sign;
        let near = self.base + word.min(i + LINK_BYTES_MAX);
        let Some(first) = signs.get(sign).filter(|spot| spot.at < near) else { return word };
        let last = first.nth + LINK_MAX - s[i..first.at - self.base].chars().count().min(LINK_MAX + 1);
        let mut open: Vec<(usize, usize)> = Vec::new();
        let mut stop = word;
        let mut skip = sign;
        let mut opened = None;
        while let Some(spot) = signs.get(sign).filter(|spot| spot.at < self.base + word && spot.nth <= last && open.len() < PAIRS_MAX) {
            worked();
            let at = spot.at - self.base;
            sign += 1;
            let closes = spot.sign.closes();
            let from = open.iter().rposition(|(opener, _)| closes >> opener & 1 == 1);
            let own = |from: &usize| matches!(spot.sign, Sign::Close(_)) || open[*from].1 + PAIRS[open[*from].0].0.len_utf8() < at;
            if let Some(from) = from.filter(own) {
                open.truncate(from);
                continue;
            }
            if closes != 0 && closes & *opened.get_or_insert_with(|| self.opened_kinds(i)) != 0 {
                stop = at;
                break;
            }
            match spot.sign {
                Sign::Close(_) => {
                    if skip + 1 == sign {
                        skip = sign;
                    }
                }
                Sign::Open(kind) => open.push((kind, word)),
                Sign::OpenQuote(kind) | Sign::EitherQuote(_, kind) => open.push((kind, at)),
                Sign::CloseQuote(_) | Sign::End => match open.last_mut() {
                    Some((_, first)) => *first = at.min(*first),
                    None => {
                        stop = at;
                        break;
                    }
                },
            }
        }
        self.sign = skip;
        stop = open.iter().map(|(_, first)| *first).fold(stop, usize::min);
        if stop < word && s[stop..].starts_with([')', ']', '}']) {
            stop = s[..stop].trim_end_matches('\\').len();
        }
        stop
    }

    fn mark_close(&self, from: usize, mark: usize) -> Option<usize> {
        let line = self.line;
        let spots = line.marks[mark].get_or_init(|| mark_spots(line.s, MARKS[mark]));
        let end = at(spots, self.base + from)? - self.base;
        (end + MARKS[mark].len() <= self.s.len()).then_some(end)
    }

    fn star_close(&self, from: usize, strong: bool) -> Option<(usize, bool)> {
        let line = self.line;
        let want = if strong { 2 } else { 1 };
        let found = at(line.stars[usize::from(strong)].get_or_init(|| star_spots(line.s, strong)), self.base + from)?;
        let (i, triple, other) = ((found >> 2) - self.base, found & 2 != 0, found & 1 != 0);
        let room = self.s.len().saturating_sub(i);
        if room < want {
            return None;
        }
        if !triple || room == want {
            return Some((i, !other));
        }
        (room >= 3).then_some((if other { i + if strong { 1 } else { 2 } } else { i }, true))
    }

    fn star_span(&mut self, i: usize, strong: bool) -> Option<(bool, usize, bool)> {
        let start = i + if strong { 2 } else { 1 };
        let (end, even) = self.star_close(start, strong)?;
        (!padded(&self.s[start..end])).then_some((strong, end, even))
    }

    fn star(&mut self, i: usize) -> Option<(String, usize)> {
        let order: &[bool] = match star_run(self.s, i) {
            3 => &[true, false],
            2 => &[true],
            _ => &[false],
        };
        let mut pick = None;
        for &strong in order {
            let hit = self.star_span(i, strong);
            if hit.is_some_and(|(_, _, even)| even) {
                pick = hit;
                break;
            }
            pick = pick.or(hit);
        }
        let (strong, end, _) = pick?;
        let (tag, len) = if strong { ("strong", 2) } else { ("em", 1) };
        Some((format!("<{tag}>{}</{tag}>", self.inner(i + len, end, self.links)), end + len))
    }

    fn emphasis(&mut self, i: usize) -> Option<(String, usize)> {
        let s = self.s;
        if s[i..].starts_with('*') {
            return self.star(i);
        }
        let (mark, tag) = [(1, "u"), (2, "s"), (3, "em")].into_iter().find(|(mark, _)| s[i..].starts_with(MARKS[*mark]))?;
        let single = MARKS[mark].len() == 1;
        if single && word_char(s[..i].chars().next_back()) {
            return None;
        }
        let start = i + MARKS[mark].len();
        let end = self.mark_close(start, mark)?;
        if padded(&s[start..end]) {
            return None;
        }
        let after = end + MARKS[mark].len();
        if single && word_char(s[after..].chars().next()) {
            return None;
        }
        Some((format!("<{tag}>{}</{tag}>", self.inner(start, end, self.links)), after))
    }

    fn size_span(&self, i: usize) -> Option<(&'static str, usize, usize)> {
        let s = self.s;
        let size = size_head(&s[i + 1..]).filter(|_| self.depth < DEPTH_MAX)?;
        let start = i + 1 + size.len() + 1;
        let end = at(self.line.brace.get_or_init(|| brace_spots(self.line.s)), self.base + start).filter(|end| *end < self.base + s.len())? - self.base;
        (!s[start..end].trim().is_empty()).then_some((size, start, end))
    }

    fn sized(&mut self, i: usize) -> Option<(String, usize)> {
        let (size, start, end) = self.size_span(i)?;
        Some((format!("<span data-size=\"{size}\">{}</span>", self.inner_at(start, end, self.links, i)), end + 1))
    }

    fn bracket_link(&mut self, i: usize) -> Option<(String, usize)> {
        let s = self.s;
        let close = self.mark_close(i + 1, 0)?;
        if !s[close + 1..].starts_with('(') {
            return None;
        }
        let end = self.target_end(close + 2)?;
        let target = s[close + 2..end].trim();
        let label = self.inner(i + 1, close, false);
        match http_url(target).filter(|_| self.links) {
            Some(href) => {
                let mut out = String::from("<a href=\"");
                push_href(&mut out, &href);
                out.push_str("\">");
                if label.is_empty() {
                    push_href(&mut out, &href);
                } else {
                    out.push_str(&label);
                }
                out.push_str("</a>");
                Some((out, end + 1))
            }
            None => Some((label, end + 1)),
        }
    }

    fn word_at(&mut self, i: usize) -> usize {
        match self.word.filter(|stop| i < *stop) {
            Some(stop) => stop,
            None => {
                let stop = i + word_stop(self.s[i..].chars(), |at| self.size_span(i + at).is_some());
                *self.word.insert(stop)
            }
        }
    }

    fn bare_link(&mut self, i: usize) -> Option<(String, usize)> {
        let s = self.s;
        if !(s[i..].starts_with("https://") || s[i..].starts_with("http://")) {
            return None;
        }
        if word_char(s[..i].chars().next_back()) {
            return None;
        }
        let stop = self.address_stop(i);
        let mut end = i.max((self.line.word_ends.get_or_init(|| word_ends(self.line.s))[self.base + stop] as usize).saturating_sub(self.base));
        if end - i > LINK_BYTES_MAX || s[i..end].chars().count() > LINK_MAX || never_a_link(&s[i..end]) {
            return None;
        }
        let mut open = 0usize;
        for b in s[i..end].bytes() {
            match b {
                b'(' => open += 1,
                b')' => open = open.saturating_sub(1),
                _ => {}
            }
        }
        if let Some((at, _)) = s[end..stop].match_indices(')').take(open).last() {
            end += at + 1;
        }
        if i + s[i..].find("//")? + 2 >= end {
            return None;
        }
        let href = http_url(&s[i..end])?;
        let mut out = String::from("<a href=\"");
        push_href(&mut out, &href);
        out.push_str("\">");
        for c in s[i..end].chars() {
            push_escaped(&mut out, c);
        }
        out.push_str("</a>");
        Some((out, end))
    }

    fn html(mut self) -> String {
        let s = self.s;
        let nests = self.depth < DEPTH_MAX;
        let mut out = String::new();
        let mut i = 0;
        while i < s.len() {
            let c = s[i..].chars().next().unwrap_or(' ');
            if c == '\\' {
                if let Some(next) = s[i + 1..].chars().next().filter(|n| PUNCT.contains(*n)) {
                    push_escaped(&mut out, next);
                    i += 1 + next.len_utf8();
                    continue;
                }
            }
            let hit = match c {
                '[' if nests => self.bracket_link(i),
                '{' if nests => self.sized(i),
                '*' | '_' | '~' if nests => self.emphasis(i),
                'h' if self.links => self.bare_link(i),
                _ => None,
            };
            if let Some((html, next)) = hit {
                out.push_str(&html);
                i = next;
                continue;
            }
            push_escaped(&mut out, c);
            i += c.len_utf8();
        }
        out
    }
}

pub(crate) fn inline(s: &str, links: bool) -> String {
    Scan::new(&Line::new(s), s, links, 0).html()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn render(md: &str) -> String {
        render_page([md].into_iter()).remove(0).html
    }

    #[test]
    fn markdown_becomes_the_allowed_tags() {
        assert_eq!(render("### hi i'm wolf\nvtuber rigger, late night\n**just chatting**"), "<h3>hi i'm wolf</h3><p>vtuber rigger, late night<br><strong>just chatting</strong></p>");
        assert_eq!(render("# big"), "<h2>big</h2>");
        assert_eq!(render("1. be nice\n2. no spoilers"), "<ol><li>be nice</li><li>no spoilers</li></ol>");
        assert_eq!(render("- **cam** iphone\n- mic"), "<ul><li><strong>cam</strong> iphone</li><li>mic</li></ul>");
        assert_eq!(render("> quoted\n> more"), "<blockquote>quoted<br>more</blockquote>");
        assert_eq!(render("one\n\ntwo"), "<p>one</p><p>two</p>");
        assert_eq!(render("*i* _e_ __u__ ~~s~~"), "<p><em>i</em> <em>e</em> <u>u</u> <s>s</s></p>");
        assert_eq!(render("snake_case_word and 2 * 3 * 4"), "<p>snake_case_word and 2 * 3 * 4</p>");
        assert_eq!(render(""), "");
    }

    #[test]
    fn markdown_links_are_http_or_plain_words() {
        assert_eq!(render("[kit](https://kit.co/wolf)"), "<p><a href=\"https://kit.co/wolf\">kit</a></p>");
        assert_eq!(render("[bad](javascript:alert(1))"), "<p>bad</p>");
        assert_eq!(render("see https://wolfhours.art."), "<p>see <a href=\"https://wolfhours.art/\">https://wolfhours.art</a>.</p>");
        assert_eq!(render("[a [b](https://x.example)](https://y.example)"), "<p><a href=\"https://x.example/\">a [b</a>](<a href=\"https://y.example/\">https://y.example</a>)</p>");
    }

    #[test]
    fn markdown_cannot_smuggle_html() {
        assert_eq!(render("<script>alert(1)</script>"), "<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>");
        assert_eq!(render("<img src=x onerror=alert(1)>"), "<p>&lt;img src=x onerror=alert(1)&gt;</p>");
        assert_eq!(render("[x](https://a.example/\"onclick=\"y)"), "<p><a href=\"https://a.example/%22onclick=%22y\">x</a></p>");
        assert_eq!(render("\\*not em\\*"), "<p>*not em*</p>");
    }

    #[test]
    fn about_sizes_render_as_whitelisted_spans() {
        assert_eq!(render("{lg|big} and {xs|tiny}"), "<p><span data-size=\"lg\">big</span> and <span data-size=\"xs\">tiny</span></p>");
        assert_eq!(render("**{2xl|loud}**"), "<p><strong><span data-size=\"2xl\">loud</span></strong></p>");
        assert_eq!(render("{xl|**bold** *it* ~~gone~~}"), "<p><span data-size=\"xl\"><strong>bold</strong> <em>it</em> <s>gone</s></span></p>");
        assert_eq!(render("{sm|a \\} b}"), "<p><span data-size=\"sm\">a } b</span></p>");
        assert_eq!(render("{huge|no} {lg|} {lg|open"), "<p>{huge|no} {lg|} {lg|open</p>");
        assert_eq!(render("\\{lg|literal}"), "<p>{lg|literal}</p>");
        assert_eq!(render("{lg|<b onclick=x>}"), "<p><span data-size=\"lg\">&lt;b onclick=x&gt;</span></p>");
        assert_eq!(render("plain words"), "<p>plain words</p>");
        assert_eq!(render("**just bold**"), "<p><strong>just bold</strong></p>");
    }

    #[test]
    fn about_mixed_marks_render_without_stray_stars() {
        let cases = [
            ("***x***", "<p><strong><em>x</em></strong></p>"),
            ("***~~x~~***", "<p><strong><em><s>x</s></em></strong></p>"),
            ("{lg|***x***}", "<p><span data-size=\"lg\"><strong><em>x</em></strong></span></p>"),
            ("***x** y*", "<p><em><strong>x</strong> y</em></p>"),
            ("***x* y**", "<p><strong><em>x</em> y</strong></p>"),
            ("gu**es***s*", "<p>gu<strong>es</strong><em>s</em></p>"),
            ("gu*es***s**", "<p>gu<em>es</em><strong>s</strong></p>"),
            ("**ab*c***", "<p><strong>ab<em>c</em></strong></p>"),
            ("*a**b***c", "<p><em>a<strong>b</strong></em>c</p>"),
        ];
        for (md, html) in cases {
            assert_eq!(render(md), html, "{md}");
        }
    }

    #[test]
    fn stars_and_underscores_render() {
        let cases = [
            ("plain", "<p>plain</p>"),
            ("**bold**", "<p><strong>bold</strong></p>"),
            ("*it*", "<p><em>it</em></p>"),
            ("_it_", "<p><em>it</em></p>"),
            ("snake_case_words", "<p>snake_case_words</p>"),
            ("2*3*4", "<p>2<em>3</em>4</p>"),
            ("2 * 3 * 4", "<p>2 * 3 * 4</p>"),
            ("**a*b**", "<p><strong>a*b</strong></p>"),
            ("*a **b** c*", "<p><em>a <strong>b</strong> c</em></p>"),
        ];
        for (md, html) in cases {
            assert_eq!(render(md), html, "{md}");
        }
    }

    #[test]
    fn about_sizes_cap_the_spans_per_block() {
        let md = "{lg|w} ".repeat(250);
        let html = render(&md);
        assert_eq!(html.matches("<span").count(), crate::about_files::SPAN_MAX);
        assert_eq!(html.matches('w').count(), 250);
    }

    fn nest(deep: usize) -> String {
        format!("{}x{}", "{lg|".repeat(deep), "}".repeat(deep))
    }

    #[test]
    fn marks_nest_to_the_limit_and_deeper_ones_are_words() {
        let open = "<span data-size=\"lg\">";
        let full = format!("{}x{}", open.repeat(DEPTH_MAX), "</span>".repeat(DEPTH_MAX));
        assert_eq!(inline(&nest(DEPTH_MAX), true), full);
        assert_eq!(inline(&nest(DEPTH_MAX + 1), true), full.replace('x', "{lg|x}"));
        let words = nest(DEPTH_MAX).replace('x', "**a** \\*b\\* https://x.example <i>");
        let kept = "**a** *b* <a href=\"https://x.example/\">https://x.example</a> &lt;i&gt;";
        assert_eq!(inline(&words, true), full.replace('x', kept));
    }

    #[test]
    fn the_editor_and_the_page_render_the_same_texts() {
        let cases: Vec<serde_json::Value> = serde_json::from_str(include_str!("../../frontend/tests/about-md-cases.json")).unwrap();
        for case in cases {
            let md = case["md"].as_str().unwrap();
            assert_eq!(render(md), case["html"].as_str().unwrap(), "{md}");
        }
    }

    #[test]
    fn the_dots_of_cut_texts_never_cut_a_short_text() {
        let tags = "<p></p>".len();
        let long = "a".repeat(10_001);
        let longs = 26;
        let room = PAGE_HTML_MAX - longs * (10_000 + tags) - tags;
        let page = |short: &str| render_page(std::iter::repeat_n(long.as_str(), longs).chain([short]));
        let fits = format!("{}{}", "🐺".repeat(room / 4), "b".repeat(room % 4));
        assert!(fits.chars().count() < 10_000);
        let dotted = format!("<p>{}…</p>", "a".repeat(10_000));

        for short in [&fits[..], &fits[..fits.len() - 1]] {
            let texts = page(short);
            let bytes: usize = texts.iter().map(|text| text.html.len()).sum();
            assert_eq!(bytes, PAGE_HTML_MAX - (fits.len() - short.len()) + longs * "…".len());
            assert!(bytes > PAGE_HTML_MAX);
            assert_eq!(texts[longs].html, format!("<p>{short}</p>"));
            assert!(!texts[longs].cut);
            assert!(texts[..longs].iter().all(|text| text.cut && text.html == dotted));
        }

        let over = page(&format!("{fits}b"));
        assert!(over[longs].cut && over[longs].html.ends_with("…</p>"));
        assert!(over[..longs].iter().all(|text| text.html == dotted));
        assert_eq!(over.iter().map(bytes_of).sum::<usize>(), PAGE_HTML_MAX);
    }

    #[test]
    fn room_that_short_texts_leave_goes_to_the_long_one() {
        let served = |texts: &[Cleaned]| texts.iter().map(bytes_of).sum::<usize>();
        for (long, letter, letters) in [("あ", "あ", 2_200), ("д", "д", 3_000), ("🐺", "🐺", 2_200), ("*a* ", "a", 5_500)] {
            let long = long.repeat(10_000 / long.chars().count());
            let short = letter.repeat(letters);
            let page = |shorts: usize, last: usize| {
                let last = letter.repeat(last);
                render_page([long.as_str()].into_iter().chain(std::iter::repeat_n(short.as_str(), shorts)).chain([last.as_str()]))
            };
            let whole = page(0, 0).remove(0).html;
            let shorts = (PAGE_HTML_MAX - whole.len()) / (short.len() + "<p></p>".len());
            let last = (PAGE_HTML_MAX - served(&page(shorts, 1))) / letter.len() + 1;
            assert!(shorts < 58 && last > 1);

            for last in [last - 1, last] {
                let texts = page(shorts, last);
                assert!(texts.iter().all(|text| !text.cut), "{letter} {last}");
                assert_eq!(texts[0].html, whole);
                assert!(served(&texts) + letter.len() * 2 > PAGE_HTML_MAX, "{letter} {last}");
            }
            for more in [1, 2, 200] {
                let texts = page(shorts, last + more);
                assert!(texts[0].cut && texts[1..].iter().all(|text| !text.cut), "{letter} {more}");
                assert_eq!(texts[1].html, format!("<p>{short}</p>"));
                let kept = texts[0].html.strip_suffix("…</p>").or(texts[0].html.strip_suffix("…</em></p>")).unwrap();
                assert!(whole.starts_with(kept), "{letter} {more}");
                assert!(whole.len() - kept.len() < more * letter.len() + 40, "{letter} {more} {}", whole.len() - kept.len());
                assert!((PAGE_HTML_MAX - 40..=PAGE_HTML_MAX).contains(&served(&texts)), "{letter} {more}");
                let again = page(shorts, last + more);
                assert!(texts.iter().zip(&again).all(|(a, b)| a.html == b.html));
            }
        }
    }

    #[test]
    fn long_texts_share_the_room_that_is_left() {
        assert_eq!(most_of(vec![200_000, 200_000]), 150_000);
        assert_eq!(most_of(vec![250_000, 10, 100_000]), 199_990);
        assert_eq!(most_of(vec![20_000, 140_000, 0, 141_000]), 140_000);
        assert_eq!(most_of(vec![30_000; 60]), TEXT_HTML_LEAST);
        let (long, middle) = ("あ".repeat(10_000), "あ".repeat(9_000));
        let texts = render_page(std::iter::repeat_n(long.as_str(), 10).chain(["あ", middle.as_str()]));
        assert!(texts[..10].iter().all(|text| text.cut && text.html == texts[0].html));
        assert!(!texts[10].cut && !texts[11].cut);
        let served: usize = texts.iter().map(bytes_of).sum();
        assert!((PAGE_HTML_MAX - 40..=PAGE_HTML_MAX).contains(&served), "{served}");
    }

    #[test]
    fn the_end_of_a_web_address_is_found_in_one_pass() {
        let address = "https://a.example";
        for behind in ["](x2) and more", " and more", "<b> and more", "\"and more", ""] {
            let text = format!("{address}{behind}");
            let mut read = 0;
            assert_eq!(word_stop(text.chars().inspect(|_| read += 1), |_| false), address.len(), "{text}");
            assert!(read <= address.len() + 2, "{read} for {text}");
        }
        let text = format!("{address}{{lg|a}}\\{{lg|{{lg|");
        let mut read = 0;
        assert_eq!(word_stop(text.chars().inspect(|_| read += 1), |at| at == address.len()), address.len());
        assert_eq!(read, address.len() + 1);
        assert_eq!(word_stop(text.chars(), |at| at > address.len()), text.len() - "{lg|".len());
        assert_eq!(word_stop("a]b)é".chars(), |_| false), 6);
    }

    fn work_of(md: &str) -> usize {
        WORK.set(0);
        to_html(md);
        WORK.get()
    }

    #[test]
    fn the_work_for_one_text_stays_under_a_limit() {
        let letters = 10_000;
        let ends = "…。、，．！？：；".chars().map(|end| (end, end));
        let pairs = PAIRS.iter().flat_map(|(open, closes)| closes.chars().map(|close| (*open, close)));
        let units = pairs.chain(ends).flat_map(|(open, close)| {
            [format!("{close})http://("), format!("{open}{close})http://("), format!("{close}1{open})http://("), format!("{close}http://x"), format!("{open}http://x{close}")]
        });
        for (at, unit) in units.chain(["http://x](".into(), "](".into(), "‹›".into()]).enumerate() {
            for deep in if at % 6 == 0 { vec![0, 4, 30] } else { vec![0] } {
                let ends = format!("http://({} }}", "“”’»«›‹‘」』】》〉）］｝)]}").repeat(deep);
                let inner: String = unit.chars().cycle().take(letters - 4 * deep - ends.chars().count()).collect();
                let work = work_of(&format!("{}{inner}{ends}", "{lg|".repeat(deep)));
                assert!(work < letters * 30, "{work} for {unit} {deep} deep");
            }
        }
    }

    #[test]
    fn tables_of_marks_are_built_once_per_line() {
        for letter in ["a", "あ"] {
            for deep in [1, 4, 30] {
                let md = (0..deep).fold(letter.repeat(5_000), |inner, _| format!("{{lg|{inner} [ * ** _ __ ~~ }}"));
                let work = work_of(&md);
                assert!(work < md.len() * 10, "{work} for {} of {letter} {deep} deep", md.len());
            }
        }
    }

    #[test]
    fn sizes_behind_addresses_grow_only_with_the_text() {
        let units = ["http://x{lg|.}", "http://x{lg|", "http://({2xl|a}", "http://[{lg|a]}", "{http://x{{lg|a}}", "\\{lg|http://x\\", "http://x](http://x{lg|.})"];
        for unit in units {
            for open in ["{lg|", "http://x/“{lg|"] {
                for deep in [0, 4, 30] {
                    let work = [2_500, 5_000, 10_000].map(|letters| {
                        let inner: String = unit.chars().cycle().take(letters - deep * (open.chars().count() + 1) - 1).collect();
                        work_of(&format!("{}{inner}a{}", open.repeat(deep), "}".repeat(deep)))
                    });
                    assert!(work[2] < 10_000 * 15, "{work:?} for {unit} {deep} deep in {open}");
                    assert!(work[2] < work[0] * 8, "{work:?} for {unit} {deep} deep in {open}");
                }
            }
        }
    }

    #[test]
    fn any_two_signs_are_read_in_one_pass() {
        let long = |unit: &str| unit.repeat(20_000 / unit.len());
        let signs = ["[", "](", "(", "&", "*", ".", " ", "http://", "]", "“", "”"];
        let took = |md: &str| {
            let start = std::time::Instant::now();
            std::hint::black_box(to_html(md));
            start.elapsed()
        };
        for (a, b) in signs.iter().flat_map(|a| signs.map(|b| (*a, b))) {
            for md in [format!("{}]({})", long(a), long(b)), format!("({}{})", long(a), long(b)), format!("{0}{0})", long(&format!("{a}{b}")))] {
                let work = work_of(&md);
                assert!(work < md.len() * 12, "{work} for {} of {a} and {b}", md.len());
                let words = "words and more ".repeat(md.len() / 15);
                assert!((0..10).any(|_| took(&md) < took(&words) * 100), "{a} and {b}");
            }
        }
    }

    #[test]
    fn hostile_text_renders_fast() {
        let long = |unit: &str| unit.repeat(20_000 / unit.len());
        let texts = [
            long("["),
            format!("{}](", long("[")),
            long("*"),
            long("** "),
            long("__ "),
            long("{lg|"),
            long("https://"),
            nest(1_999),
            format!("{}{}", "{lg|**a __b ~~c ".repeat(400), " d~~ e__ f**}".repeat(270)),
        ];
        for md in texts {
            let took = (0..3)
                .map(|_| {
                    let start = std::time::Instant::now();
                    std::hint::black_box(render(&md));
                    start.elapsed()
                })
                .min()
                .unwrap();
            assert!(took < std::time::Duration::from_secs(3), "{took:?} for {}", &md[..20]);
        }
    }
}
