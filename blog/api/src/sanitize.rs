const ALLOWED: &[&str] = &[
    "p", "br", "b", "strong", "i", "em", "u", "s", "del", "a", "ul", "ol", "li", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote",
    "pre", "code", "table", "thead", "tbody", "tr", "th", "td", "img", "hr", "span", "sup", "sub", "kbd",
];

const DROP_WITH_CONTENT: &[&str] = &[
    "script", "style", "iframe", "object", "embed", "noscript", "template", "textarea", "svg", "math", "title", "xmp", "noembed",
    "noframes", "head",
];

pub fn sanitize_html(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut i = 0;
    let bytes = raw.as_bytes();
    while i < bytes.len() {
        if bytes[i] == b'<' {
            if let Some(end) = raw[i..].find('>') {
                let inner = &raw[i + 1..i + end];
                if inner.starts_with('/') {
                    let name = inner[1..].split_whitespace().next().unwrap_or("").to_ascii_lowercase();
                    if ALLOWED.contains(&name.as_str()) {
                        write_close(&mut out, &name);
                    }
                } else if inner.starts_with('!') || inner.starts_with('?') {
                } else {
                    let closing = inner.trim_end().ends_with('/');
                    let (name, rest) = split_tag(inner.trim_end_matches('/'));
                    let name = name.to_ascii_lowercase();
                    let base = tag_name(&name);
                    if ALLOWED.contains(&name.as_str()) {
                        write_open(&mut out, &name, rest, closing);
                    } else if DROP_WITH_CONTENT.contains(&base) {
                        if let Some(skip) = skip_foreign(raw, i + end + 1, base) {
                            i = skip;
                            continue;
                        }
                    }
                }
                i += end + 1;
                continue;
            }
        }
        if bytes[i] == b'&' {
            if let Some(semi) = raw[i..].find(';') {
                let ent = &raw[i..=i + semi];
                if matches!(ent, "&amp;" | "&lt;" | "&gt;" | "&quot;" | "&#39;") {
                    out.push_str(ent);
                    i += semi + 1;
                    continue;
                }
            }
        }
        let ch = raw[i..].chars().next().unwrap();
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            _ => out.push(ch),
        }
        i += ch.len_utf8();
    }
    out
}

fn write_open(out: &mut String, name: &str, rest: &str, self_close: bool) {
    out.push('<');
    out.push_str(name);
    if let Some(attrs) = clean_attrs(name, rest) {
        out.push(' ');
        out.push_str(&attrs);
    }
    if self_close || name == "br" || name == "hr" || name == "img" {
        out.push_str(" />");
    } else {
        out.push('>');
    }
}

fn write_close(out: &mut String, name: &str) {
    out.push('<');
    out.push('/');
    out.push_str(name);
    out.push('>');
}

fn tag_name(name: &str) -> &str {
    let end = name.find(|c: char| !c.is_ascii_alphanumeric()).unwrap_or(name.len());
    &name[..end]
}

fn skip_foreign(raw: &str, from: usize, name: &str) -> Option<usize> {
    let close = format!("</{name}");
    let lower = raw.to_ascii_lowercase();
    let mut i = from;
    while i < raw.len() {
        if lower[i..].starts_with(&close) {
            let after = i + close.len();
            let next = lower[after..].chars().next();
            if matches!(next, Some(c) if c == '>' || c == '/' || c.is_ascii_whitespace()) {
                if let Some(gt) = raw[after..].find('>') {
                    return Some(after + gt + 1);
                }
                return None;
            }
        }
        i += raw[i..].chars().next().unwrap().len_utf8();
    }
    None
}

fn split_tag(tag: &str) -> (&str, &str) {
    let tag = tag.trim();
    let mut parts = tag.splitn(2, char::is_whitespace);
    (parts.next().unwrap_or(""), parts.next().unwrap_or(""))
}

fn clean_attrs(name: &str, rest: &str) -> Option<String> {
    let mut out = Vec::new();
    let mut aligned = false;
    for (k, v) in parse_attrs(rest) {
        let v = decode_entities(&v);
        match (name, k.as_str()) {
            (_, "class") if name == "code" || name == "pre" || name == "span" => {
                if v.starts_with("language-") && v.len() <= 48 && v.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_') {
                    out.push(format!("class=\"{}\"", esc_attr(&v)));
                }
            }
            ("a", "href") => {
                if let Some(href) = safe_href(&v) {
                    out.push(format!("href=\"{}\"", esc_attr(href)));
                }
            }
            ("img", "src") if v.starts_with("/media/") && !v.contains('"') && !v.chars().any(|c| c.is_control()) && v.len() <= 512 => {
                out.push(format!("src=\"{}\"", esc_attr(&v)));
            }
            ("img", "alt") if v.len() <= 500 => out.push(format!("alt=\"{}\"", esc_attr(&v))),
            ("th" | "td", "align") if !aligned && matches!(v.as_str(), "left" | "right" | "center") => {
                aligned = true;
                out.push(format!("align=\"{v}\""));
            }
            ("th" | "td", "style") if !aligned => {
                if let Some(side) = text_align(&v) {
                    aligned = true;
                    out.push(format!("align=\"{side}\""));
                }
            }
            _ => {}
        }
    }
    if name == "img" {
        out.push("loading=\"lazy\"".to_owned());
        out.push("decoding=\"async\"".to_owned());
    }
    if out.is_empty() {
        None
    } else {
        Some(out.join(" "))
    }
}

fn parse_attrs(rest: &str) -> Vec<(String, String)> {
    let mut attrs = Vec::new();
    let mut i = 0;
    let b = rest.as_bytes();
    while i < b.len() {
        while i < b.len() && b[i].is_ascii_whitespace() {
            i += 1;
        }
        let start = i;
        while i < b.len() && (b[i].is_ascii_alphanumeric() || b[i] == b'-') {
            i += 1;
        }
        if i == start {
            break;
        }
        let key = rest[start..i].to_ascii_lowercase();
        while i < b.len() && b[i].is_ascii_whitespace() {
            i += 1;
        }
        let val = if i < b.len() && b[i] == b'=' {
            i += 1;
            while i < b.len() && b[i].is_ascii_whitespace() {
                i += 1;
            }
            let q = b.get(i).copied();
            if q == Some(b'"') || q == Some(b'\'') {
                let q = b[i];
                i += 1;
                let vstart = i;
                while i < b.len() && b[i] != q {
                    i += 1;
                }
                let out = rest[vstart..i].to_owned();
                if i < b.len() && b[i] == q {
                    i += 1;
                }
                out
            } else {
                let vstart = i;
                while i < b.len() && !b[i].is_ascii_whitespace() {
                    i += 1;
                }
                rest[vstart..i].to_owned()
            }
        } else {
            String::new()
        };
        attrs.push((key, val));
    }
    attrs
}

fn esc_attr(s: &str) -> String {
    s.replace('&', "&amp;").replace('"', "&quot;").replace('<', "&lt;").replace('>', "&gt;")
}

fn decode_entities(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(amp) = rest.find('&') {
        out.push_str(&rest[..amp]);
        rest = &rest[amp..];
        let decoded = rest[1..].find(';').filter(|&semi| semi <= 10).and_then(|semi| {
            let body = &rest[1..=semi];
            let ch = match body {
                "amp" => Some('&'),
                "lt" => Some('<'),
                "gt" => Some('>'),
                "quot" => Some('"'),
                "apos" => Some('\''),
                "tab" | "Tab" => Some('\t'),
                "newline" | "NewLine" => Some('\n'),
                "colon" | "Colon" => Some(':'),
                "sol" => Some('/'),
                "bsol" => Some('\\'),
                "num" => Some('#'),
                _ => {
                    let num = body.strip_prefix('#')?;
                    let code = match num.strip_prefix(['x', 'X']) {
                        Some(hex) => u32::from_str_radix(hex, 16).ok()?,
                        None => num.parse::<u32>().ok()?,
                    };
                    Some(char::from_u32(code).filter(|&c| c != '\0').unwrap_or('\u{fffd}'))
                }
            }?;
            Some((ch, semi + 2))
        });
        match decoded {
            Some((ch, len)) => {
                out.push(ch);
                rest = &rest[len..];
            }
            None => {
                out.push('&');
                rest = &rest[1..];
            }
        }
    }
    out.push_str(rest);
    out
}

fn safe_href(raw: &str) -> Option<&str> {
    let v = raw.trim_matches(|c: char| c.is_ascii_whitespace() || c.is_control());
    if v.is_empty() || v.len() > 2048 || v.chars().any(|c| c.is_control()) {
        return None;
    }
    let lower = v.to_ascii_lowercase();
    let ok = if lower.starts_with("https://") || lower.starts_with("http://") || lower.starts_with("mailto:") {
        true
    } else if v.starts_with('#') {
        true
    } else if let Some(after) = v.strip_prefix('/') {
        !after.starts_with('/') && !after.starts_with('\\')
    } else {
        false
    };
    ok.then_some(v)
}

fn text_align(style: &str) -> Option<&'static str> {
    style.split(';').find_map(|decl| {
        let (k, v) = decl.split_once(':')?;
        if !k.trim().eq_ignore_ascii_case("text-align") {
            return None;
        }
        match v.trim().to_ascii_lowercase().as_str() {
            "left" => Some("left"),
            "center" => Some("center"),
            "right" => Some("right"),
            _ => None,
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn drops_script() {
        assert_eq!(sanitize_html("<script>x</script><p>ok</p>"), "<p>ok</p>");
    }

    #[test]
    fn keeps_code_class() {
        assert_eq!(
            sanitize_html("<pre><code class=\"language-rust\">fn main() {}</code></pre>"),
            "<pre><code class=\"language-rust\">fn main() {}</code></pre>"
        );
    }

    #[test]
    fn img_must_be_media() {
        let ok = sanitize_html("<img src=\"/media/a.png\" alt=\"x\">");
        assert!(ok.contains("/media/a.png"));
        assert!(ok.contains("alt=\"x\""));
        assert!(!sanitize_html("<img src=\"https://evil.example/x\">").contains("src="));
    }

    #[test]
    fn small_tags_are_kept() {
        let got = sanitize_html("<p><kbd>Ctrl</kbd> x<sup>2</sup> h<sub>2</sub>o</p><h5>five</h5><h6>six</h6>");
        assert_eq!(got, "<p><kbd>Ctrl</kbd> x<sup>2</sup> h<sub>2</sub>o</p><h5>five</h5><h6>six</h6>");
    }

    #[test]
    fn unknown_tags_keep_their_text() {
        assert_eq!(sanitize_html("<p><mark>hi</mark> <abbr title=\"x\">ok</abbr></p>"), "<p>hi ok</p>");
        assert_eq!(sanitize_html("<details><summary>s</summary>body</details>"), "sbody");
    }

    #[test]
    fn dangerous_tags_lose_their_content() {
        for raw in [
            "<script>alert(1)</script>",
            "<SCRIPT type=\"x\">alert(1)</SCRIPT>",
            "<style>body{}</style>",
            "<iframe src=\"x\">fallback</iframe>",
            "<object>fallback</object>",
            "<embed>fallback</embed>",
            "<noscript>fallback</noscript>",
            "<template>fallback</template>",
            "<textarea>fallback</textarea>",
            "<svg><text>fallback</text></svg>",
            "<math><mi>fallback</mi></math>",
        ] {
            let got = sanitize_html(&format!("{raw}<p>ok</p>"));
            assert_eq!(got, "<p>ok</p>", "{raw}");
        }
    }

    #[test]
    fn attribute_entities_are_not_doubled() {
        assert_eq!(
            sanitize_html("<a href=\"https://a.com/?a=1&amp;b=2&#x27;\">x</a>"),
            "<a href=\"https://a.com/?a=1&amp;b=2'\">x</a>"
        );
        assert_eq!(
            sanitize_html("<a href=\"#a&quot;onmouseover=&quot;x\">x</a>"),
            "<a href=\"#a&quot;onmouseover=&quot;x\">x</a>"
        );
    }
}

