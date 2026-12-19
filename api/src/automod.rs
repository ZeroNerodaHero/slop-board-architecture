use std::collections::HashMap;
use std::sync::{Arc, Mutex, OnceLock};

use aho_corasick::{AhoCorasick, MatchKind};
use unicode_normalization::char::{decompose_compatible, is_combining_mark};

pub(crate) const MAX_WORD_CHARS: usize = 64;
pub(crate) const MAX_WORDS: i64 = 500;
const MAX_PATTERN_RUN: u32 = 2;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Kind {
    Letter,
    Ambig,
    Space,
    Junk,
}

struct Unit {
    c: char,
    ambig: bool,
    start: usize,
    end: usize,
    opens: bool,
    closes: bool,
}

#[derive(Clone, Debug)]
pub(crate) struct Entry {
    pub(crate) c: char,
    pub(crate) count: u32,
    pub(crate) start: usize,
    pub(crate) end: usize,
    first_open: Option<u32>,
    open_byte: usize,
    last_close: Option<u32>,
    close_byte: usize,
}

#[cfg(test)]
thread_local! {
    static WORK: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}

#[cfg(test)]
fn tick() {
    WORK.with(|w| w.set(w.get() + 1));
}

#[cfg(not(test))]
fn tick() {}

fn invisible(c: char) -> bool {
    matches!(c,
        '\u{00AD}' | '\u{034F}' | '\u{061C}' | '\u{115F}' | '\u{1160}' | '\u{17B4}' | '\u{17B5}' | '\u{180B}'..='\u{180F}'
        | '\u{200B}'..='\u{200F}' | '\u{202A}'..='\u{202E}' | '\u{2060}'..='\u{206F}' | '\u{3164}' | '\u{FE00}'..='\u{FE0F}'
        | '\u{FEFF}' | '\u{FFA0}' | '\u{E0000}'..='\u{E007F}' | '\u{E0100}'..='\u{E01EF}')
}

fn letter_alike(c: char) -> Option<&'static str> {
    Some(match c {
        'l' | 'ı' | 'ł' | 'і' | 'ӏ' | 'ι' | 'ɩ' | 'ǀ' => "i",
        'а' | 'α' | 'ɑ' => "a",
        'в' | 'β' | 'ь' | 'ъ' => "b",
        'е' | 'ε' | 'є' => "e",
        'к' | 'κ' => "k",
        'м' => "m",
        'н' | 'η' | 'п' | 'ŋ' => "n",
        'о' | 'ο' | 'ø' | 'σ' => "o",
        'р' | 'ρ' => "p",
        'с' | 'ϲ' => "c",
        'т' | 'τ' => "t",
        'у' | 'γ' | 'ү' => "y",
        'х' | 'χ' => "x",
        'ј' => "j",
        'ѕ' | 'ς' => "s",
        'ԁ' | 'đ' => "d",
        'ɡ' => "g",
        'г' => "r",
        'ν' => "v",
        'υ' | 'μ' => "u",
        'ω' | 'ш' => "w",
        'ζ' => "z",
        'ы' => "bi",
        'ß' => "ss",
        'æ' => "ae",
        'œ' => "oe",
        _ => return None,
    })
}

fn symbol_alike(c: char) -> Option<char> {
    Some(match c {
        '1' | '!' | '|' | '¡' => 'i',
        '3' | '€' => 'e',
        '4' | '@' => 'a',
        '0' => 'o',
        '5' | '$' => 's',
        '7' | '+' => 't',
        '8' => 'b',
        '9' => 'g',
        _ => return None,
    })
}

fn fold(c: char, out: &mut impl FnMut(char, Kind)) {
    if let Some(m) = symbol_alike(c) {
        out(m, Kind::Ambig);
        return;
    }
    if let Some(s) = letter_alike(c) {
        for m in s.chars() {
            out(m, Kind::Letter);
        }
        return;
    }
    if c.is_alphanumeric() {
        out(c, Kind::Letter);
    } else if c.is_whitespace() {
        out(' ', Kind::Space);
    } else {
        out(c, Kind::Junk);
    }
}

fn each_folded(src: char, out: &mut impl FnMut(char, Kind)) {
    if invisible(src) {
        return;
    }
    decompose_compatible(src, |d| {
        if is_combining_mark(d) || invisible(d) {
            return;
        }
        for l in d.to_lowercase() {
            if is_combining_mark(l) {
                continue;
            }
            fold(l, out);
        }
    });
}

fn units(text: &str) -> Vec<Unit> {
    let mut units: Vec<Unit> = Vec::with_capacity(text.len());
    let mut gap = 0usize;
    let mut spaced = false;
    for (at, src) in text.char_indices() {
        tick();
        let end = at + src.len_utf8();
        each_folded(src, &mut |c, kind| match kind {
            Kind::Space => {
                spaced = true;
                gap += 1;
            }
            Kind::Junk => gap += 1,
            Kind::Letter | Kind::Ambig => {
                let opens = units.is_empty() || spaced || gap >= 2;
                if opens {
                    if let Some(last) = units.last_mut() {
                        last.closes = true;
                    }
                }
                units.push(Unit { c, ambig: kind == Kind::Ambig, start: at, end, opens, closes: false });
                gap = 0;
                spaced = false;
            }
        });
    }
    if let Some(last) = units.last_mut() {
        last.closes = true;
    }
    let mut from = 0;
    while from < units.len() {
        let mut to = from + 1;
        while to < units.len() && !units[to].opens {
            tick();
            to += 1;
        }
        if let Some(first) = units[from..to].iter().position(|u| {
            tick();
            !u.ambig
        }) {
            units[from + first].opens = true;
        }
        if let Some(last) = units[from..to].iter().rposition(|u| {
            tick();
            !u.ambig
        }) {
            units[from + last].closes = true;
        }
        from = to;
    }
    units
}

pub(crate) fn collapse(text: &str) -> Vec<Entry> {
    let mut out: Vec<Entry> = Vec::with_capacity(text.len());
    for u in units(text) {
        tick();
        match out.last_mut() {
            Some(e) if e.c == u.c => {
                if u.opens && e.first_open.is_none() {
                    e.first_open = Some(e.count);
                    e.open_byte = u.start;
                }
                if u.closes {
                    e.last_close = Some(e.count);
                    e.close_byte = u.end;
                }
                e.count += 1;
                e.end = u.end;
            }
            _ => out.push(Entry {
                c: u.c,
                count: 1,
                start: u.start,
                end: u.end,
                first_open: u.opens.then_some(0),
                open_byte: u.start,
                last_close: u.closes.then_some(0),
                close_byte: u.end,
            }),
        }
    }
    out
}

pub(crate) fn normalize(word: &str) -> String {
    let mut out = String::new();
    for e in collapse(word) {
        for _ in 0..e.count.min(MAX_PATTERN_RUN) {
            out.push(e.c);
        }
    }
    out
}

pub(crate) fn match_range(word: &str, nq: &str) -> Option<(usize, usize)> {
    let wanted: Vec<char> = nq.chars().collect();
    if wanted.is_empty() {
        return None;
    }
    let entries = collapse(word);
    let mut chars: Vec<char> = Vec::new();
    let mut owner: Vec<usize> = Vec::new();
    for (i, e) in entries.iter().enumerate() {
        for _ in 0..e.count.min(MAX_PATTERN_RUN) {
            chars.push(e.c);
            owner.push(i);
        }
    }
    let at = chars.windows(wanted.len()).position(|w| w == wanted.as_slice())?;
    let first = &entries[owner[at]];
    let last = &entries[owner[at + wanted.len() - 1]];
    let start = word[..first.start].chars().count();
    let end = word[..last.end].chars().count();
    Some((start, end))
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum WordFault {
    Empty,
    TooLong,
}

pub(crate) fn check_word(raw: &str) -> Result<(String, String), WordFault> {
    let word = raw.trim();
    if word.chars().count() > MAX_WORD_CHARS {
        return Err(WordFault::TooLong);
    }
    let normalized = normalize(word);
    if normalized.is_empty() {
        return Err(WordFault::Empty);
    }
    Ok((word.to_owned(), normalized))
}

#[derive(Clone, Debug)]
pub(crate) struct Banned {
    pub(crate) word: String,
    pub(crate) normalized: String,
}

struct Pattern {
    runs: Vec<u32>,
    word: String,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Mode {
    #[default]
    Censor,
    Block,
}

impl Mode {
    pub(crate) fn as_str(self) -> &'static str {
        match self {
            Mode::Censor => "censor",
            Mode::Block => "block",
        }
    }

    pub(crate) fn of(raw: &str) -> Mode {
        if raw == "block" {
            Mode::Block
        } else {
            Mode::Censor
        }
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(crate) struct Settings {
    pub(crate) mode: Mode,
    pub(crate) warns_before_timeout: i32,
    pub(crate) window_minutes: i32,
    pub(crate) timeout_seconds: i32,
    pub(crate) warns_before_ban: i32,
}

pub(crate) struct Matcher {
    ac: Option<AhoCorasick>,
    groups: Vec<Vec<Pattern>>,
    pub(crate) settings: Settings,
    pub(crate) version: i64,
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) struct Hit {
    pub(crate) word: String,
    pub(crate) start: usize,
    pub(crate) end: usize,
}

impl Matcher {
    pub(crate) fn new(words: &[Banned], settings: Settings, version: i64) -> Matcher {
        let mut keys: Vec<String> = Vec::new();
        let mut groups: Vec<Vec<Pattern>> = Vec::new();
        let mut index: HashMap<String, usize> = HashMap::new();
        for w in words {
            let entries = collapse(&w.normalized);
            if entries.is_empty() {
                continue;
            }
            let key: String = entries.iter().map(|e| e.c).collect();
            let runs = entries.iter().map(|e| e.count.min(MAX_PATTERN_RUN)).collect();
            let at = *index.entry(key.clone()).or_insert_with(|| {
                keys.push(key);
                groups.push(Vec::new());
                groups.len() - 1
            });
            groups[at].push(Pattern { runs, word: w.word.clone() });
        }
        let ac = if keys.is_empty() { None } else { AhoCorasick::builder().match_kind(MatchKind::Standard).build(&keys).ok() };
        Matcher { ac, groups, settings, version }
    }

    pub(crate) fn is_empty(&self) -> bool {
        self.ac.is_none()
    }

    pub(crate) fn find(&self, text: &str) -> Option<Hit> {
        self.scan(text, false).into_iter().next()
    }

    pub(crate) fn find_all(&self, text: &str) -> Vec<Hit> {
        self.scan(text, true)
    }

    pub(crate) fn censor(&self, text: &str) -> Option<String> {
        let hits = self.find_all(text);
        if hits.is_empty() {
            return None;
        }
        Some(mask(text, &hits))
    }

    fn scan(&self, text: &str, all: bool) -> Vec<Hit> {
        let mut out = Vec::new();
        let Some(ac) = self.ac.as_ref() else { return out };
        let entries = collapse(text);
        let mut hay = String::with_capacity(entries.len());
        let mut at: Vec<u32> = Vec::with_capacity(entries.len());
        for (i, e) in entries.iter().enumerate() {
            tick();
            hay.push(e.c);
            for _ in 0..e.c.len_utf8() {
                at.push(i as u32);
            }
        }
        for m in ac.find_overlapping_iter(&hay) {
            let from = at[m.start()] as usize;
            let to = at[m.end() - 1] as usize + 1;
            let span = &entries[from..to];
            tick();
            for p in &self.groups[m.pattern().as_usize()] {
                tick();
                if let Some((start, end)) = accept(span, p) {
                    out.push(Hit { word: p.word.clone(), start, end });
                    if !all {
                        return out;
                    }
                    break;
                }
            }
        }
        out
    }
}

fn l_alike(c: char) -> bool {
    matches!(c, 'l' | 'ł' | 'ǀ' | 'ӏ')
}

fn is_vowel(src: char) -> bool {
    if invisible(src) {
        return false;
    }
    let mut vowel = false;
    decompose_compatible(src, |d| {
        if is_combining_mark(d) || invisible(d) {
            return;
        }
        for l in d.to_lowercase() {
            if is_combining_mark(l) || l_alike(l) {
                continue;
            }
            fold(l, &mut |c, kind| {
                if matches!(kind, Kind::Letter | Kind::Ambig) && matches!(c, 'a' | 'e' | 'i' | 'o' | 'u') {
                    vowel = true;
                }
            });
        }
    });
    vowel
}

pub(crate) fn mask(text: &str, hits: &[Hit]) -> String {
    let mut spans: Vec<(usize, usize)> = hits.iter().map(|h| (h.start, h.end)).collect();
    spans.sort_unstable();
    let mut merged: Vec<(usize, usize)> = Vec::with_capacity(spans.len());
    for (start, end) in spans {
        match merged.last_mut() {
            Some(last) if start <= last.1 => last.1 = last.1.max(end),
            _ => merged.push((start, end)),
        }
    }
    let mut out = String::with_capacity(text.len());
    let mut at = 0;
    for (start, end) in merged {
        out.push_str(&text[at..start]);
        let span = &text[start..end];
        if span.chars().any(is_vowel) {
            let mut masked = false;
            for c in span.chars() {
                if masked && is_combining_mark(c) {
                    continue;
                }
                masked = is_vowel(c);
                out.push(if masked { '*' } else { c });
            }
        } else {
            let n = span.chars().count();
            for (i, c) in span.chars().enumerate() {
                let keep = (n > 1 && i == 0) || (n > 2 && i == n - 1);
                out.push(if keep { c } else { '*' });
            }
        }
        at = end;
    }
    out.push_str(&text[at..]);
    out
}

fn accept(span: &[Entry], p: &Pattern) -> Option<(usize, usize)> {
    let last = span.len() - 1;
    for (k, e) in span.iter().enumerate() {
        tick();
        let edge = k == 0 || k == last;
        if !edge && e.count < p.runs[k] {
            return None;
        }
    }
    let first = &span[0];
    let tail = &span[last];
    let open = first.first_open?;
    let close = tail.last_close?;
    if last == 0 {
        if close < open || close - open + 1 < p.runs[0] {
            return None;
        }
        return Some((first.open_byte, tail.close_byte));
    }
    if first.count - open < p.runs[0] || close + 1 < p.runs[last] {
        return None;
    }
    Some((first.open_byte, tail.close_byte))
}

type Cache = Mutex<HashMap<String, Arc<Matcher>>>;

fn cache() -> &'static Cache {
    static CACHE: OnceLock<Cache> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

pub(crate) fn cached(group: &str, version: i64) -> Option<Arc<Matcher>> {
    let held = cache().lock().unwrap_or_else(|e| e.into_inner());
    held.get(group).filter(|m| m.version == version).cloned()
}

pub(crate) fn keep(group: &str, matcher: Arc<Matcher>) {
    cache().lock().unwrap_or_else(|e| e.into_inner()).insert(group.to_owned(), matcher);
}

pub(crate) fn forget(group: &str) {
    cache().lock().unwrap_or_else(|e| e.into_inner()).remove(group);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn matcher(words: &[&str]) -> Matcher {
        let list: Vec<Banned> = words.iter().map(|w| Banned { word: w.to_string(), normalized: normalize(w) }).collect();
        Matcher::new(&list, Settings::default(), 0)
    }

    fn hit(m: &Matcher, text: &str) -> Option<String> {
        m.find(text).map(|h| text[h.start..h.end].to_owned())
    }

    #[test]
    fn leetspeak_and_symbols_fold_to_the_word() {
        let m = matcher(&["nigger"]);
        for text in ["n1gg3r", "N.I.G.G.E.R", "niiiigger", "n!gg3r", "you n1gg3r!", "NIGGER", "n-i-g-g-e-r", "n i g g e r"] {
            assert!(m.find(text).is_some(), "{text}");
        }
    }

    #[test]
    fn a_shorter_run_than_the_word_is_not_it() {
        let m = matcher(&["nigger"]);
        assert!(m.find("niger").is_none());
        assert!(m.find("the niger river").is_none());
        assert!(m.find("nigeria").is_none());
    }

    #[test]
    fn full_width_cyrillic_and_accents_fold() {
        let m = matcher(&["nigger"]);
        assert!(m.find("ｎｉｇｇｅｒ").is_some());
        assert!(m.find("n\u{0456}gg\u{0435}r").is_some());
        assert!(m.find("n\u{00EF}gg\u{00E9}r").is_some());
        assert!(m.find("ni\u{0308}gge\u{0301}r").is_some());
        let a = matcher(&["ass"]);
        assert!(a.find("αss").is_some());
        assert!(a.find("α\u{200B}ss").is_some());
    }

    #[test]
    fn zero_width_characters_inside_do_not_hide_it() {
        let m = matcher(&["nigger"]);
        assert!(m.find("n\u{200B}i\u{200C}g\u{200D}g\u{2060}e\u{FEFF}r").is_some());
        assert!(m.find("ni\u{00AD}gg\u{FE0F}er").is_some());
    }

    #[test]
    fn whole_word_and_substring() {
        let whole = matcher(&["ass"]);
        assert!(whole.find("class").is_none());
        assert!(whole.find("classic").is_none());
        assert!(whole.find("has").is_none());
        assert!(whole.find("was sad").is_none());
        assert_eq!(hit(&whole, "my ass").as_deref(), Some("ass"));
        assert_eq!(hit(&whole, "my ass!").as_deref(), Some("ass"));
        assert!(whole.find("a s s").is_some());
        assert!(whole.find("@ss").is_some());
        assert!(whole.find("a$$").is_some());
        let dotted = matcher(&["nigger"]);
        assert!(dotted.find("n.i.g.g.e.r").is_some());
        let spaced = matcher(&["kill yourself"]);
        assert!(spaced.find("k i l l y o u r s e l f").is_some());
    }

    #[test]
    fn a_search_points_at_the_original_letters() {
        let at = |word: &str, q: &str| match_range(word, &normalize(q));
        assert_eq!(at("copium", "c0"), Some((0, 2)));
        assert_eq!(at("discord.gg", "c0"), Some((3, 5)));
        assert_eq!(at("discord.gg", "dgg"), Some((6, 10)));
        assert_eq!(at("c.o.p.i.u.m", "cop"), Some((0, 5)));
        assert_eq!(at("N1gg3r", "igge"), Some((1, 5)));
        assert_eq!(at("ｃｏｐｉｕｍ", "pi"), Some((2, 4)));
        assert_eq!(at("touch grass", "h g"), Some((4, 7)));
        assert_eq!(at("copium", "zz"), None);
        assert_eq!(at("copium", ""), None);
    }

    #[test]
    fn a_word_with_spaces_spans_words() {
        let m = matcher(&["kill yourself"]);
        assert!(m.find("just kill yourself now").is_some());
        assert!(m.find("k i l l y o u r s e l f").is_some());
        assert!(m.find("skill yourselfie").is_none());
    }

    #[test]
    fn the_range_points_at_the_original_slice() {
        let m = matcher(&["nigger"]);
        assert_eq!(hit(&m, "hey n1gg3r ok").as_deref(), Some("n1gg3r"));
        assert_eq!(hit(&m, "hé ｎｉｇｇｅｒ!").as_deref(), Some("ｎｉｇｇｅｒ"));
        assert_eq!(hit(&m, "yo n.i.g.g.e.r.").as_deref(), Some("n.i.g.g.e.r"));
        let a = matcher(&["ass"]);
        assert_eq!(hit(&a, "was  ass").as_deref(), Some("ass"));
        let h = a.find("my ass").unwrap();
        assert_eq!((h.word.as_str(), h.start, h.end), ("ass", 3, 6));
    }

    #[test]
    fn a_word_is_saved_normalized() {
        assert_eq!(normalize("N1gg3r"), "nigger");
        assert_eq!(normalize("Ass"), "ass");
        assert_eq!(normalize("niiiigger"), "niigger");
        assert_eq!(check_word("  ...  "), Err(WordFault::Empty));
        assert_eq!(check_word(&"a".repeat(65)), Err(WordFault::TooLong));
        assert_eq!(check_word(" Hello ").unwrap(), ("Hello".to_owned(), "heiio".to_owned()));
    }

    #[test]
    fn nothing_banned_finds_nothing() {
        let m = matcher(&[]);
        assert!(m.is_empty());
        assert!(m.find("anything").is_none());
    }

    fn censored(words: &[&str], text: &str) -> Option<String> {
        matcher(words).censor(text)
    }

    #[test]
    fn censor_stars_the_vowels_and_keeps_the_case() {
        assert_eq!(censored(&["nigger"], "nigger").as_deref(), Some("n*gg*r"));
        assert_eq!(censored(&["nigger"], "NIGGER").as_deref(), Some("N*GG*R"));
        assert_eq!(censored(&["nigger"], "NiGgEr").as_deref(), Some("N*Gg*r"));
        assert_eq!(censored(&["nigger"], "hello nigger bye").as_deref(), Some("hello n*gg*r bye"));
        assert_eq!(censored(&["nigger"], "niiiigger").as_deref(), Some("n****gg*r"));
        assert_eq!(censored(&["nigger"], "hello there"), None);
    }

    #[test]
    fn censor_stars_leetspeak_and_look_alikes() {
        let m = matcher(&["nigger"]);
        assert_eq!(m.censor("n1gg3r").as_deref(), Some("n*gg*r"));
        assert_eq!(m.censor("N!GG3R").as_deref(), Some("N*GG*R"));
        assert_eq!(m.censor("yo n.i.g.g.e.r.").as_deref(), Some("yo n.*.g.g.*.r."));
        assert_eq!(m.censor("n\u{00EF}gg\u{00E9}r").as_deref(), Some("n*gg*r"));
        assert_eq!(m.censor("ni\u{0308}gge\u{0301}r").as_deref(), Some("n*gg*r"));
        assert_eq!(m.censor("ｎｉｇｇｅｒ").as_deref(), Some("ｎ*ｇｇ*ｒ"));
        assert_eq!(m.censor("n\u{0456}gg\u{0435}r").as_deref(), Some("n*gg*r"));
        assert_eq!(censored(&["ass"], "@ss and 4$$").as_deref(), Some("*ss and *$$"));
        assert_eq!(censored(&["kill yourself"], "just KILL YOURSELF now").as_deref(), Some("just K*LL Y**RS*LF now"));
    }

    #[test]
    fn censor_stars_every_hit() {
        let m = matcher(&["nigger", "ass"]);
        assert_eq!(m.find_all("nigger ass n1gg3r").len(), 3);
        assert_eq!(m.censor("nigger, my ass, N1GG3R!").as_deref(), Some("n*gg*r, my *ss, N*GG*R!"));
    }

    #[test]
    fn censor_keeps_to_whole_words() {
        let m = matcher(&["ass"]);
        assert_eq!(m.censor("a classic class"), None);
        assert_eq!(m.censor("class ass").as_deref(), Some("class *ss"));
        assert_eq!(m.censor("a s s").as_deref(), Some("* s s"));
    }

    #[test]
    fn censor_hides_the_inside_of_a_word_with_no_vowel() {
        assert_eq!(censored(&["brb"], "ok brb").as_deref(), Some("ok b*b"));
        assert_eq!(censored(&["shh"], "SHHHH").as_deref(), Some("S***H"));
        assert_eq!(censored(&["fk"], "fk").as_deref(), Some("f*"));
        assert_eq!(censored(&["zz"], "z").as_deref(), None);
    }

    #[test]
    fn work_grows_with_the_text_not_the_list() {
        let words: Vec<String> = (0..1000).map(|i| format!("zq{i:04}x")).collect();
        let list: Vec<Banned> = words.iter().map(|w| Banned { word: w.clone(), normalized: normalize(w) }).collect();
        let many = Matcher::new(&list, Settings::default(), 0);
        let one = Matcher::new(&list[500..501], Settings::default(), 0);
        let short: String = "the quick brown fox jumps over a lazy dog. ".repeat(10_000 / 43 + 1).chars().take(10_000).collect();
        let long: String = short.repeat(10);
        let work = |m: &Matcher, text: &str| {
            WORK.with(|w| w.set(0));
            let found = m.find_all(text).len();
            (WORK.with(|w| w.get()), found)
        };
        let (small, none) = work(&many, &short);
        let (big, _) = work(&many, &long);
        assert_eq!(none, 0);
        assert!(small >= short.len(), "{small}");
        assert!(big <= small * 11, "10k {small} 100k {big}");
        assert_eq!(work(&one, &long).0, big);
        let hits: String = "zq0500x ".repeat(1000);
        let (all, found) = work(&many, &hits);
        assert_eq!(found, 1000);
        let (lone, alone) = work(&one, &hits);
        assert_eq!(alone, found);
        assert!(all <= lone * 2, "1000 words {all} 1 word {lone}");
        assert!(all <= hits.len() * 20, "{all}");
    }
}
