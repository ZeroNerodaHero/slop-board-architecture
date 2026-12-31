use serde_json::Value;
use url::Url;

use crate::og::{self, Page, DESCRIPTION_CHARS, SITE_CHARS, TITLE_CHARS};

const REDDIT: [&str; 7] = ["reddit.com", "www.reddit.com", "old.reddit.com", "new.reddit.com", "np.reddit.com", "sh.reddit.com", "m.reddit.com"];
const X: [&str; 6] = ["x.com", "www.x.com", "twitter.com", "www.twitter.com", "mobile.twitter.com", "mobile.x.com"];

fn named(url: &Url, hosts: &[&str]) -> bool {
    url.host_str().is_some_and(|host| hosts.contains(&host))
}

fn plain_word(raw: &str) -> bool {
    !raw.is_empty() && raw.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

fn reddit_post(url: &Url) -> Option<String> {
    if !named(url, &REDDIT) {
        return None;
    }
    let segs: Vec<&str> = url.path().split('/').filter(|s| !s.is_empty()).collect();
    match segs[..] {
        [kind @ ("r" | "user" | "u"), place, "comments", id, ..] if plain_word(place) && plain_word(id) => Some(format!("https://www.reddit.com/{kind}/{place}/comments/{id}/")),
        _ => None,
    }
}

fn x_post(url: &Url) -> Option<String> {
    if !named(url, &X) {
        return None;
    }
    let segs: Vec<&str> = url.path().split('/').filter(|s| !s.is_empty()).collect();
    match segs[..] {
        [who, "status" | "statuses", id, ..] if plain_word(who) && id.bytes().all(|b| b.is_ascii_digit()) => Some(format!("https://x.com/{who}/status/{id}")),
        ["i", "web", "status", id, ..] if id.bytes().all(|b| b.is_ascii_digit()) => Some(format!("https://x.com/i/status/{id}")),
        _ => None,
    }
}

pub(crate) fn address(url: &Url) -> Option<Url> {
    if let Some(post) = reddit_post(url) {
        return Url::parse_with_params("https://www.reddit.com/oembed", [("url", post)]).ok();
    }
    Url::parse_with_params("https://publish.x.com/oembed", [("omit_script", "1"), ("dnt", "1"), ("url", &x_post(url)?)]).ok()
}

pub(crate) fn says_nothing(url: &Url) -> bool {
    named(url, &X)
}

fn first_words(html: &str) -> &str {
    let from = html.find("<p").and_then(|p| html[p..].find('>').map(|gt| p + gt + 1));
    let Some(from) = from else { return "" };
    let end = html[from..].find("</p>").map_or(html.len(), |e| e + from);
    &html[from..end]
}

pub(crate) fn parse(json: &[u8], base: &Url) -> Option<Page> {
    let v: Value = serde_json::from_slice(json).ok()?;
    let raw = |key: &str| v.get(key).and_then(Value::as_str);
    let text = |key: &str, max: usize| raw(key).map(|s| og::plain(s, max)).filter(|s| !s.is_empty());
    let author = text("author_name", SITE_CHARS);
    let words = Some(og::plain(first_words(raw("html").unwrap_or("")), DESCRIPTION_CHARS)).filter(|w| !w.is_empty());
    let title = text("title", TITLE_CHARS).or_else(|| {
        let said = og::plain(words.as_deref()?, TITLE_CHARS);
        Some(author.as_ref().map_or(said.clone(), |who| og::plain(&format!("{who}: {said}"), TITLE_CHARS)))
    })?;
    let image = raw("thumbnail_url").and_then(|src| og::absolute(src, base));
    let site = text("provider_name", SITE_CHARS);
    let description = words.or(author);
    Some(Page { site, title: Some(title), description, image, color: None })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn asked(raw: &str) -> Option<String> {
        address(&Url::parse(raw).unwrap()).map(|url| url.to_string())
    }

    #[test]
    fn a_post_on_reddit_or_x_is_read_from_its_public_data() {
        let reddit = "https://www.reddit.com/oembed?url=https%3A%2F%2Fwww.reddit.com%2Fr%2Fannouncements%2Fcomments%2Fpbmy5y%2F";
        for raw in [
            "https://www.reddit.com/r/announcements/comments/pbmy5y/debate_dissent/",
            "https://old.reddit.com/r/announcements/comments/pbmy5y",
            "https://reddit.com/r/announcements/comments/pbmy5y/debate/h9abcde/?context=3",
        ] {
            assert_eq!(asked(raw).as_deref(), Some(reddit), "{raw}");
        }
        let x = "https://publish.x.com/oembed?omit_script=1&dnt=1&url=https%3A%2F%2Fx.com%2Fjack%2Fstatus%2F20";
        for raw in ["https://x.com/jack/status/20", "https://twitter.com/jack/status/20?s=20", "https://mobile.twitter.com/jack/status/20/photo/1"] {
            assert_eq!(asked(raw).as_deref(), Some(x), "{raw}");
        }
    }

    #[test]
    fn other_pages_have_no_such_address() {
        for raw in [
            "https://www.reddit.com/r/linux/",
            "https://www.reddit.com/user/spez/",
            "https://www.reddit.com/comments/pbmy5y",
            "https://x.com/jack",
            "https://x.com/jack/status/20x",
            "https://x.com/ja%20ck/status/20",
            "https://reddit.com.evil.example/r/a/comments/b/",
            "https://notx.com/jack/status/20",
            "https://example.com/r/a/comments/b/",
        ] {
            assert_eq!(asked(raw), None, "{raw}");
        }
        assert!(says_nothing(&Url::parse("https://x.com/jack").unwrap()));
        assert!(!says_nothing(&Url::parse("https://www.reddit.com/r/linux/").unwrap()));
    }

    #[test]
    fn the_answer_becomes_a_page_of_plain_words() {
        let base = Url::parse("https://www.reddit.com/oembed").unwrap();
        let post = br#"{"author_name":"spez","html":"<blockquote><a href=\"https://www.reddit.com/\">Debate</a></blockquote>","provider_name":"reddit","title":"Debate, <b>dissent</b> &amp; protest"}"#;
        let page = parse(post, &base).unwrap();
        assert_eq!((page.site.as_deref(), page.title.as_deref(), page.description.as_deref(), page.image), (Some("reddit"), Some("Debate, dissent & protest"), Some("spez"), None));
        let said = br#"{"author_name":"jack","html":"<blockquote class=\"twitter-tweet\"><p lang=\"en\" dir=\"ltr\">just setting up my twttr<script>x</script></p>&mdash; jack (@jack)</blockquote>","provider_name":"X"}"#;
        let page = parse(said, &base).unwrap();
        assert_eq!(page.site.as_deref(), Some("X"));
        assert!(page.title.as_deref().unwrap().starts_with("jack: just setting up my twttr"));
        for nothing in [&b"not json"[..], b"{}", br#"{"title":"","html":"<a href=\"https://x.com/jack\">Posts by jack</a>","provider_name":"X"}"#] {
            assert_eq!(parse(nothing, &base), None);
        }
    }
}
