use axum::extract::State;
use axum::http::header;
use axum::response::{IntoResponse, Response};
use chrono::{DateTime, Utc};
use sqlx::FromRow;

use crate::posts::ApiError;
use crate::App;

#[derive(FromRow)]
struct Row {
    slug: String,
    title: String,
    description: String,
    body_html: String,
    body_md: String,
    published_at: Option<DateTime<Utc>>,
    updated_at: DateTime<Utc>,
}

pub async fn feed(State(app): State<App>) -> Result<Response, ApiError> {
    let mut rows: Vec<Row> = sqlx::query_as(
        "SELECT slug, title, description, body_html, body_md, published_at, updated_at FROM blog_posts
         WHERE published_at IS NOT NULL AND published_at <= NOW()
         ORDER BY published_at DESC LIMIT 50",
    )
    .fetch_all(&app.db)
    .await?;
    for row in &mut rows {
        row.body_html = crate::md::render(&row.body_md);
    }
    let mut res = build(&app.public_url, &rows).into_response();
    res.headers_mut()
        .insert(header::CONTENT_TYPE, "application/rss+xml; charset=utf-8".parse().unwrap());
    res.headers_mut()
        .insert(header::CACHE_CONTROL, "public, max-age=300".parse().unwrap());
    Ok(res)
}

fn build(site: &str, rows: &[Row]) -> String {
    let mut xml = String::from(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<rss version=\"2.0\" xmlns:atom=\"http://www.w3.org/2005/Atom\" xmlns:content=\"http://purl.org/rss/1.0/modules/content/\">\n<channel>\n",
    );
    xml.push_str(&format!("<title>{}</title>\n", esc("nodentity blog")));
    xml.push_str(&format!("<link>{}</link>\n", esc(site)));
    xml.push_str("<description>tech writing</description>\n");
    xml.push_str(&format!(
        "<atom:link href=\"{}\" rel=\"self\" type=\"application/rss+xml\"/>\n",
        esc(&format!("{site}/feed.xml"))
    ));
    let newest = rows
        .iter()
        .map(|r| r.published_at.map_or(r.updated_at, |p| p.max(r.updated_at)))
        .max();
    if let Some(newest) = newest {
        xml.push_str(&format!("<lastBuildDate>{}</lastBuildDate>\n", rfc822(newest)));
    }
    for row in rows {
        let link = format!("{site}/{}", row.slug);
        let date = row.published_at.unwrap_or(row.updated_at);
        let description = if row.description.trim().is_empty() {
            excerpt(&row.body_html, 200)
        } else {
            row.description.clone()
        };
        xml.push_str("<item>\n");
        xml.push_str(&format!("<title>{}</title>\n", esc(&row.title)));
        xml.push_str(&format!("<link>{}</link>\n", esc(&link)));
        xml.push_str(&format!("<guid>{}</guid>\n", esc(&link)));
        xml.push_str(&format!("<pubDate>{}</pubDate>\n", rfc822(date)));
        if !description.is_empty() {
            xml.push_str(&format!("<description>{}</description>\n", esc(&description)));
        }
        if !row.body_html.trim().is_empty() {
            xml.push_str(&format!(
                "<content:encoded>{}</content:encoded>\n",
                cdata(&absolute_urls(&row.body_html, site))
            ));
        }
        xml.push_str("</item>\n");
    }
    xml.push_str("</channel>\n</rss>");
    xml.retain(xml_char);
    xml
}

fn xml_char(c: char) -> bool {
    matches!(c, '\t' | '\n' | '\r' | '\u{20}'..='\u{d7ff}' | '\u{e000}'..='\u{fffd}' | '\u{10000}'..)
}

fn rfc822(t: DateTime<Utc>) -> String {
    t.format("%a, %d %b %Y %H:%M:%S +0000").to_string()
}

fn cdata(s: &str) -> String {
    format!("<![CDATA[{}]]>", s.replace("]]>", "]]]]><![CDATA[>"))
}

fn absolute_urls(html: &str, site: &str) -> String {
    let mut out = String::with_capacity(html.len());
    let mut rest = html;
    while let Some(open) = rest.find('<') {
        out.push_str(&rest[..open]);
        rest = &rest[open..];
        let close = rest.find('>').map_or(rest.len(), |i| i + 1);
        out.push_str(&absolute_tag(&rest[..close], site));
        rest = &rest[close..];
    }
    out.push_str(rest);
    out
}

fn absolute_tag(tag: &str, site: &str) -> String {
    let mut out = String::with_capacity(tag.len());
    let mut rest = tag;
    loop {
        let next = [" src=\"", " href=\""]
            .iter()
            .filter_map(|attr| rest.find(attr).map(|i| (i, attr.len())))
            .min();
        let Some((i, len)) = next else {
            out.push_str(rest);
            break;
        };
        let end = i + len;
        out.push_str(&rest[..end]);
        rest = &rest[end..];
        if rest.starts_with('/') && !rest.starts_with("//") {
            out.push_str(site);
        }
    }
    out
}

fn excerpt(html: &str, max: usize) -> String {
    let mut text = String::with_capacity(html.len());
    let mut in_tag = false;
    for c in html.chars() {
        match c {
            '<' => {
                in_tag = true;
                text.push(' ');
            }
            '>' if in_tag => in_tag = false,
            _ if !in_tag => text.push(c),
            _ => {}
        }
    }
    let text = text
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&#x27;", "'")
        .replace("&nbsp;", " ")
        .replace("&amp;", "&");
    let joined = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if joined.chars().count() <= max {
        return joined;
    }
    let cut: String = joined.chars().take(max).collect();
    let cut = match cut.rfind(' ') {
        Some(i) if i > cut.len() / 2 => &cut[..i],
        _ => cut.as_str(),
    };
    format!("{}\u{2026}", cut.trim_end())
}

fn esc(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(s: &str) -> DateTime<Utc> {
        DateTime::parse_from_rfc3339(s).unwrap().with_timezone(&Utc)
    }

    fn row(slug: &str, description: &str, body_html: &str) -> Row {
        Row {
            slug: slug.into(),
            title: "a < b & \"c\"".into(),
            description: description.into(),
            body_html: body_html.into(),
            body_md: String::new(),
            published_at: Some(at("2026-01-02T03:04:05Z")),
            updated_at: at("2026-02-03T04:05:06Z"),
        }
    }

    #[test]
    fn escapes_text_fields() {
        let xml = build("https://blog.example", &[row("hi", "x & y", "<p>z</p>")]);
        assert!(xml.contains("<title>a &lt; b &amp; &quot;c&quot;</title>"));
        assert!(xml.contains("<description>x &amp; y</description>"));
        assert!(xml.contains("<guid>https://blog.example/hi</guid>"));
    }

    #[test]
    fn channel_has_self_link_and_build_date() {
        let xml = build("https://blog.example", &[row("hi", "", "<p>z</p>")]);
        assert!(xml.contains("xmlns:atom=\"http://www.w3.org/2005/Atom\""));
        assert!(xml.contains("xmlns:content=\"http://purl.org/rss/1.0/modules/content/\""));
        assert!(xml.contains("<atom:link href=\"https://blog.example/feed.xml\" rel=\"self\" type=\"application/rss+xml\"/>"));
        assert!(xml.contains("<lastBuildDate>Tue, 03 Feb 2026 04:05:06 +0000</lastBuildDate>"));
        assert!(xml.contains("<pubDate>Fri, 02 Jan 2026 03:04:05 +0000</pubDate>"));
        assert!(!build("https://blog.example", &[]).contains("lastBuildDate"));
    }

    #[test]
    fn cdata_splits_terminator() {
        let xml = build("https://blog.example", &[row("hi", "d", "<p>a]]>b</p>")]);
        assert!(xml.contains("<content:encoded><![CDATA[<p>a]]]]><![CDATA[>b</p>]]></content:encoded>"));
    }

    #[test]
    fn characters_xml_forbids_are_left_out() {
        let mut bad = row("hi", "d\u{8}e", "<pre>\u{1b}[31mred\u{1b}[0m\n\tcaf\u{e9} \u{1f600}\u{ffff}</pre>");
        bad.title = "one\u{b}two".into();
        let xml = build("https://blog.example", &[bad]);
        assert!(xml.contains("<title>onetwo</title>"));
        assert!(xml.contains("<description>de</description>"));
        assert!(xml.contains("<pre>[31mred[0m\n\tcaf\u{e9} \u{1f600}</pre>"));
        assert!(xml.chars().all(xml_char));
    }

    #[test]
    fn rewrites_root_relative_urls() {
        let html = "<img src=\"/media/a.png\" alt=\"a\"><a href=\"/other\">x</a><a href=\"//cdn.x/y\">y</a><a href=\"https://z/\">z</a><a href=\"#top\">t</a>";
        assert_eq!(
            absolute_urls(html, "https://blog.example"),
            "<img src=\"https://blog.example/media/a.png\" alt=\"a\"><a href=\"https://blog.example/other\">x</a><a href=\"//cdn.x/y\">y</a><a href=\"https://z/\">z</a><a href=\"#top\">t</a>"
        );
        let xml = build("https://blog.example", &[row("hi", "d", "<img src=\"/media/b.png\">")]);
        assert!(xml.contains("<![CDATA[<img src=\"https://blog.example/media/b.png\">]]>"));
    }

    #[test]
    fn code_and_prose_are_not_rewritten() {
        let html = "<pre><code class=\"language-html\">&lt;img src=\"/x\"&gt;</code></pre>\n<p>use src=\"/logo.png\" or href=\"/a\"</p>";
        assert_eq!(absolute_urls(html, "https://blog.example"), html);
    }

    #[test]
    fn missing_summary_uses_body_text() {
        let xml = build("https://blog.example", &[row("hi", "  ", "<h1>Title</h1>\n<p>fish &amp; <em>chips</em></p>")]);
        assert!(xml.contains("<description>Title fish &amp; chips</description>"));
        let got = excerpt(&format!("<p>{}</p>", "word ".repeat(100)), 200);
        assert!(got.chars().count() <= 201);
        assert!(got.ends_with("word\u{2026}"));
    }
}
