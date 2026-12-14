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
            to += 1;
        }
        if let Some(first) = units[from..to].iter().position(|u| !u.ambig) {
            units[from + first].opens = true;
        }
        if let Some(last) = units[from..to].iter().rposition(|u| !u.ambig) {
            units[from + last].closes = true;
        }
        from = to;
    }
    units
}

pub(crate) fn collapse(text: &str) -> Vec<Entry> {
    let mut out: Vec<Entry> = Vec::with_capacity(text.len());
    for u in units(text) {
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
    pub(crate) whole_word: bool,
}

struct Pattern {
    runs: Vec<u32>,
    word: String,
    whole: bool,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(crate) struct Settings {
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
            groups[at].push(Pattern { runs, word: w.word.clone(), whole: w.whole_word });
        }
        let ac = if keys.is_empty() { None } else { AhoCorasick::builder().match_kind(MatchKind::Standard).build(&keys).ok() };
        Matcher { ac, groups, settings, version }
    }

    pub(crate) fn is_empty(&self) -> bool {
        self.ac.is_none()
    }

    pub(crate) fn find(&self, text: &str) -> Option<Hit> {
        let ac = self.ac.as_ref()?;
        let entries = collapse(text);
        let mut hay = String::with_capacity(entries.len());
        let mut at: Vec<u32> = Vec::with_capacity(entries.len());
        for (i, e) in entries.iter().enumerate() {
            hay.push(e.c);
            for _ in 0..e.c.len_utf8() {
                at.push(i as u32);
            }
        }
        for m in ac.find_overlapping_iter(&hay) {
            let from = at[m.start()] as usize;
            let to = at[m.end() - 1] as usize + 1;
            let span = &entries[from..to];
            for p in &self.groups[m.pattern().as_usize()] {
                if let Some((start, end)) = accept(span, p) {
                    return Some(Hit { word: p.word.clone(), start, end });
                }
            }
        }
        None
    }
}

fn accept(span: &[Entry], p: &Pattern) -> Option<(usize, usize)> {
    let last = span.len() - 1;
    for (k, e) in span.iter().enumerate() {
        let edge = p.whole && (k == 0 || k == last);
        if !edge && e.count < p.runs[k] {
            return None;
        }
    }
    if !p.whole {
        return Some((span[0].start, span[last].end));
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

    fn matcher(words: &[(&str, bool)]) -> Matcher {
        let list: Vec<Banned> = words.iter().map(|(w, whole)| Banned { word: w.to_string(), normalized: normalize(w), whole_word: *whole }).collect();
        Matcher::new(&list, Settings::default(), 0)
    }

    fn hit(m: &Matcher, text: &str) -> Option<String> {
        m.find(text).map(|h| text[h.start..h.end].to_owned())
    }

    #[test]
    fn leetspeak_and_symbols_fold_to_the_word() {
        let m = matcher(&[("nigger", true)]);
        for text in ["n1gg3r", "N.I.G.G.E.R", "niiiigger", "n!gg3r", "you n1gg3r!", "NIGGER", "n-i-g-g-e-r", "n i g g e r"] {
            assert!(m.find(text).is_some(), "{text}");
        }
    }

    #[test]
    fn a_shorter_run_than_the_word_is_not_it() {
        let m = matcher(&[("nigger", true)]);
        assert!(m.find("niger").is_none());
        assert!(m.find("the niger river").is_none());
        assert!(m.find("nigeria").is_none());
    }

    #[test]
    fn full_width_cyrillic_and_accents_fold() {
        let m = matcher(&[("nigger", true)]);
        assert!(m.find("ｎｉｇｇｅｒ").is_some());
        assert!(m.find("n\u{0456}gg\u{0435}r").is_some());
        assert!(m.find("n\u{00EF}gg\u{00E9}r").is_some());
        assert!(m.find("ni\u{0308}gge\u{0301}r").is_some());
        let a = matcher(&[("ass", true)]);
        assert!(a.find("αss").is_some());
        assert!(a.find("α\u{200B}ss").is_some());
    }

    #[test]
    fn zero_width_characters_inside_do_not_hide_it() {
        let m = matcher(&[("nigger", true)]);
        assert!(m.find("n\u{200B}i\u{200C}g\u{200D}g\u{2060}e\u{FEFF}r").is_some());
        assert!(m.find("ni\u{00AD}gg\u{FE0F}er").is_some());
    }

    #[test]
    fn whole_word_and_substring() {
        let whole = matcher(&[("ass", true)]);
        assert!(whole.find("class").is_none());
        assert!(whole.find("classic").is_none());
        assert!(whole.find("has").is_none());
        assert!(whole.find("was sad").is_none());
        assert_eq!(hit(&whole, "my ass").as_deref(), Some("ass"));
        assert_eq!(hit(&whole, "my ass!").as_deref(), Some("ass"));
        assert!(whole.find("a s s").is_some());
        assert!(whole.find("@ss").is_some());
        assert!(whole.find("a$$").is_some());
        let sub = matcher(&[("ass", false)]);
        assert!(sub.find("classic").is_some());
        assert!(sub.find("has").is_none());
    }

    #[test]
    fn a_word_with_spaces_spans_words() {
        let m = matcher(&[("kill yourself", true)]);
        assert!(m.find("just kill yourself now").is_some());
        assert!(m.find("k i l l y o u r s e l f").is_some());
        assert!(m.find("skill yourselfie").is_none());
    }

    #[test]
    fn the_range_points_at_the_original_slice() {
        let m = matcher(&[("nigger", true)]);
        assert_eq!(hit(&m, "hey n1gg3r ok").as_deref(), Some("n1gg3r"));
        assert_eq!(hit(&m, "hé ｎｉｇｇｅｒ!").as_deref(), Some("ｎｉｇｇｅｒ"));
        assert_eq!(hit(&m, "yo n.i.g.g.e.r.").as_deref(), Some("n.i.g.g.e.r"));
        let a = matcher(&[("ass", true)]);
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

    #[test]
    fn work_grows_with_the_text_not_the_list() {
        let words: Vec<String> = (0..1000).map(|i| format!("zq{i:04}x")).collect();
        let list: Vec<Banned> = words.iter().map(|w| Banned { word: w.clone(), normalized: normalize(w), whole_word: true }).collect();
        let m = Matcher::new(&list, Settings::default(), 0);
        let short: String = "the quick brown fox jumps over a lazy dog. ".repeat(10_000 / 43 + 1).chars().take(10_000).collect();
        let long: String = short.repeat(10);
        let time = |text: &str| {
            let start = std::time::Instant::now();
            for _ in 0..5 {
                assert!(m.find(text).is_none());
            }
            start.elapsed()
        };
        time(&short);
        let small = time(&short);
        let big = time(&long);
        assert!(big <= small * 40 + std::time::Duration::from_millis(200), "10k {small:?} 100k {big:?}");
    }
}
