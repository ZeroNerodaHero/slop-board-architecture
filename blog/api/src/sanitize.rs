const ALLOWED: &[&str] = &[
    "p", "br", "b", "strong", "i", "em", "u", "s", "del", "a", "ul", "ol", "li", "h1", "h2", "h3", "h4", "blockquote", "pre",
    "code", "table", "thead", "tbody", "tr", "th", "td", "img", "hr", "span",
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
                    if ALLOWED.contains(&name.as_str()) {
                        write_open(&mut out, &name, rest, closing);
                    } else if !closing {
                        if let Some(skip) = skip_foreign(raw, i + end + 1, &name) {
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

fn skip_foreign(raw: &str, from: usize, name: &str) -> Option<usize> {
    let close = format!("</{name}>");
    let close_len = close.len();
    let lower = raw.to_ascii_lowercase();
    let mut i = from;
    while i < raw.len() {
        if lower[i..].starts_with(&close) {
            return Some(i + close_len);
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
    for (k, v) in parse_attrs(rest) {
        match (name, k.as_str()) {
            (_, "class") if name == "code" || name == "pre" || name == "span" => {
                if v.starts_with("language-") && v.len() <= 48 && v.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_') {
                    out.push(format!("class=\"{}\"", esc_attr(&v)));
                }
            }
            ("a", "href") if http_url(&v) => out.push(format!("href=\"{}\"", esc_attr(&v))),
            ("img", "src") if v.starts_with("/media/") && !v.contains('"') && v.len() <= 512 => {
                out.push(format!("src=\"{}\"", esc_attr(&v)));
            }
            ("img", "alt") if v.len() <= 500 => out.push(format!("alt=\"{}\"", esc_attr(&v))),
            ("th" | "td", "align") if matches!(v.as_str(), "left" | "right" | "center") => {
                out.push(format!("align=\"{v}\""));
            }
            _ => {}
        }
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
    s.replace('&', "&amp;").replace('"', "&quot;")
}

pub fn http_url(raw: &str) -> bool {
    let raw = raw.trim();
    raw.starts_with("https://") || raw.starts_with("http://")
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
}