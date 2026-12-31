use unicode_properties::{GeneralCategory, GeneralCategoryGroup, UnicodeGeneralCategory};
use url::{Host, Url};

use crate::og;

const LABEL_MAX: usize = 120;
const DEST_MAX: usize = 500;
const HOST_MAX: usize = 80;
const ACTING_PATHS: [&str; 8] = ["/api", "/chat/", "/rt", "/events", "/voice", "/_slot/", "/link", "/oauth"];
const LOCAL_TLDS: [&str; 7] = ["localhost", "local", "localdomain", "internal", "lan", "home", "arpa"];
const OPEN_BEFORE: &str = "([{\"'>\u{201c}\u{2018}\u{00ab}";
const OPEN_AFTER: &str = "[(\"'\u{201c}\u{2018}\u{00ab}";
const DEST_BAD: &str = "<>\"`\\[]";
const BARE_TRAIL: &str = ".,!?:;'\"\u{00bb}\u{2019}";

fn hidden(c: char) -> bool {
    matches!(u32::from(c),
        0..=0x1f | 0x7f..=0x9f | 0xad | 0x61c | 0x200b | 0x200e | 0x200f | 0x2028..=0x202e | 0x2060..=0x2064 | 0x2066..=0x2069 | 0xfeff | 0xe0000..=0xe007f)
}

fn space(c: char) -> bool {
    c == '\u{feff}' || (c != '\u{85}' && c.is_whitespace())
}

fn word(c: char) -> bool {
    matches!(c.general_category_group(), GeneralCategoryGroup::Letter | GeneralCategoryGroup::Number)
}

fn starts(line: &[char], at: usize, head: &str) -> bool {
    head.chars().enumerate().all(|(i, c)| line.get(at + i).is_some_and(|got| got.eq_ignore_ascii_case(&c)))
}

fn starts_http(line: &[char], at: usize) -> bool {
    starts(line, at, "https://") || starts(line, at, "http://")
}

fn site_path_refused(path: &str) -> bool {
    let mut path = path.to_owned();
    for _ in 0..3 {
        let Some(next) = decoded(&path) else { return true };
        if next == path {
            break;
        }
        path = next;
    }
    if decoded(&path).is_none_or(|next| next != path) || path.contains('\\') {
        return true;
    }
    let mut flat = String::with_capacity(path.len());
    for c in path.to_lowercase().chars() {
        if c != '/' || !flat.ends_with('/') {
            flat.push(c);
        }
    }
    flat.split('/').any(|part| part == "." || part == "..") || ACTING_PATHS.iter().any(|acting| flat.starts_with(acting))
}

fn decoded(raw: &str) -> Option<String> {
    let b = raw.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' {
            let hex = b.get(i + 1..i + 3).filter(|hex| hex.iter().all(u8::is_ascii_hexdigit))?;
            out.push(u8::from_str_radix(std::str::from_utf8(hex).ok()?, 16).ok()?);
            i += 3;
        } else {
            out.push(b[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

fn without_list(mut url: Url) -> Url {
    let Some(query) = url.query().filter(|q| !q.is_empty()) else { return url };
    let kept: Vec<&str> = query.split('&').filter(|pair| decoded(&pair.split('=').next().unwrap_or("").replace('+', " ")).as_deref() != Some("list")).collect();
    let kept = kept.join("&");
    url.set_query((!kept.is_empty()).then_some(kept.as_str()));
    url
}

fn bare_host(host: &str) -> &str {
    host.strip_prefix("www.").unwrap_or(host)
}

fn safe(dest: &[char], site: Option<&str>) -> Option<Url> {
    let units: usize = dest.iter().map(|c| c.len_utf16()).sum();
    if units == 0 || units > DEST_MAX || !starts_http(dest, 0) || dest.iter().any(|c| *c <= ' ' || hidden(*c) || DEST_BAD.contains(*c)) {
        return None;
    }
    let url = Url::parse(&dest.iter().collect::<String>()).ok()?;
    if !url.username().is_empty() || url.password().is_some() || url.as_str().len() > DEST_MAX {
        return None;
    }
    let Some(Host::Domain(host)) = url.host() else { return None };
    if host.len() > HOST_MAX || !host.contains('.') || host.split('.').any(str::is_empty) || host.bytes().all(|b| b.is_ascii_digit() || b == b'.') {
        return None;
    }
    let top = host.rsplit('.').next().unwrap_or("");
    let named = top.len() >= 2 && top.bytes().all(|b| b.is_ascii_lowercase());
    if !(named || top.starts_with("xn--")) || LOCAL_TLDS.contains(&top) {
        return None;
    }
    if site.is_none_or(|site| bare_host(host) != bare_host(site)) {
        return Some(url);
    }
    if site_path_refused(url.path()) {
        return None;
    }
    Some(without_list(url))
}

fn bare_end(line: &[char], from: usize, star_open: bool) -> usize {
    let mut round = 0i32;
    let mut curly = 0i32;
    let mut end = from;
    while let Some(&c) = line.get(end) {
        if space(c) || DEST_BAD.contains(c) || og::STOPS.contains(c) {
            break;
        }
        match c {
            ')' => round += 1,
            '(' => round -= 1,
            '}' => curly += 1,
            '{' => curly -= 1,
            _ => {}
        }
        end += 1;
    }
    while end > from {
        let c = line[end - 1];
        match c {
            ')' if round > 0 => round -= 1,
            '}' if curly > 0 => curly -= 1,
            '*' if star_open && end >= 2 && closes(line[end - 2]) => {}
            _ if BARE_TRAIL.contains(c) => {}
            _ => break,
        }
        end -= 1;
    }
    end
}

fn closes(c: char) -> bool {
    c.len_utf16() == 1 && (word(c) || c == ')' || c == '*')
}

fn written_link(line: &[char], at: usize, site: Option<&str>) -> Option<(usize, Url)> {
    let mut units = 0;
    let mut close = at + 1;
    loop {
        match *line.get(close)? {
            ']' => break,
            '[' => return None,
            c => units += c.len_utf16(),
        }
        if units > LABEL_MAX {
            return None;
        }
        close += 1;
    }
    let start = close + 2;
    if line.get(close + 1) != Some(&'(') || !starts_http(line, start) {
        return None;
    }
    let mut depth = 0;
    let mut units = 0;
    let mut end = start;
    loop {
        let c = *line.get(end)?;
        match c {
            '(' => depth += 1,
            ')' if depth == 0 => break,
            ')' => depth -= 1,
            c if space(c) || DEST_BAD.contains(c) => return None,
            _ => {}
        }
        units += c.len_utf16();
        if units > DEST_MAX {
            return None;
        }
        end += 1;
    }
    let url = safe(&line[start..end], site)?;
    line[at + 1..close].iter().any(|c| !space(*c)).then_some((end + 1, url))
}

fn opens(line: &[char], at: usize, end: usize) -> bool {
    let before = at.checked_sub(1).map(|i| line[i]);
    let after = line.get(end).copied();
    let word_after = after.is_some_and(word);
    if before.is_some_and(|c| c != '\\' && !space(c)) && !word_after {
        return false;
    }
    before.is_none_or(|c| space(c) || OPEN_BEFORE.contains(c))
        && after.is_some_and(|c| (word_after && c.general_category() != GeneralCategory::ModifierLetter) || OPEN_AFTER.contains(c))
}

fn in_line(line: &[char], site: Option<&str>, found: &mut Vec<Url>) {
    let mut star_open = false;
    let mut i = 0;
    while i < line.len() {
        let digit = |at: usize| line.get(at).is_some_and(char::is_ascii_digit);
        if line[i] == '>' && line.get(i + 1) == Some(&'>') && digit(i + 2) {
            i += 2;
            while digit(i) {
                i += 1;
            }
            continue;
        }
        let www = starts(line, i, "www.");
        if (www || starts_http(line, i)) && !i.checked_sub(1).is_some_and(|at| word(line[at])) {
            let end = bare_end(line, i, star_open);
            let text: Vec<char> = if www { "https://".chars().chain(line[i..end].iter().copied()).collect() } else { line[i..end].to_vec() };
            found.extend(safe(&text, site));
            i = end;
            continue;
        }
        if line[i] == '[' {
            if let Some((end, url)) = written_link(line, i, site) {
                found.push(url);
                i = end;
                continue;
            }
        }
        if line[i] == '*' {
            let end = (i..line.len()).find(|at| line[*at] != '*').unwrap_or(line.len());
            star_open |= end - i <= 3 && opens(line, i, end);
            i = end;
            continue;
        }
        i += 1;
    }
}

pub(crate) fn of(text: &str, site: Option<&str>) -> Vec<Url> {
    let mut found = Vec::new();
    for line in text.replace("\r\n", "\n").split(['\n', '\r']) {
        in_line(&line.chars().collect::<Vec<char>>(), site, &mut found);
    }
    found
}

fn has_player(url: &Url) -> bool {
    og::poster(url).is_some() || og::is_video_file(url)
}

pub(crate) fn card_link(links: &[Url]) -> Option<&Url> {
    links.iter().find(|url| !has_player(url))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde::Deserialize;

    #[derive(Deserialize)]
    struct Case {
        text: String,
        links: Vec<String>,
        card: Option<String>,
    }

    #[test]
    fn the_server_finds_the_links_the_page_draws() {
        let cases: Vec<Case> = serde_json::from_str(include_str!("../../frontend/tests/post-link-cases.json")).unwrap();
        assert!(cases.len() > 40);
        for case in cases {
            let site = Some("nodentity.xyz");
            let links = of(&case.text, site);
            assert_eq!(links.iter().map(Url::to_string).collect::<Vec<_>>(), case.links, "{:?}", case.text);
            assert_eq!(card_link(&links).map(Url::to_string), case.card, "{:?}", case.text);
        }
    }

    #[test]
    fn a_long_post_is_read_quickly() {
        let started = std::time::Instant::now();
        for raw in ["[a](http://", "http://a.b((((", "**[", "www.", ">>1http://x.yz/"] {
            of(&raw.repeat(20_000 / raw.len()), None);
        }
        assert!(started.elapsed() < std::time::Duration::from_secs(5), "{:?}", started.elapsed());
    }
}
