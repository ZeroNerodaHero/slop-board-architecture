use pulldown_cmark::{html, Options, Parser};

use crate::sanitize::sanitize_html;

pub fn render(md: &str) -> String {
    let mut opts = Options::empty();
    opts.insert(Options::ENABLE_TABLES);
    opts.insert(Options::ENABLE_STRIKETHROUGH);
    opts.insert(Options::ENABLE_TASKLISTS);
    let parser = Parser::new_ext(md, opts);
    let mut html_out = String::new();
    html::push_html(&mut html_out, parser);
    sanitize_html(&html_out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fenced_code_gets_language() {
        let got = render("```rust\nfn main() {}\n```");
        assert!(got.contains("language-rust"));
        assert!(got.contains("fn main()"));
    }

    #[test]
    fn text_keeps_newlines_quotes_and_unicode() {
        let got = render("# hi\n\nit's \"caf\u{e9}\" \u{1f600}\n\n~~~\na\nb\n~~~");
        assert!(!got.contains('\\'));
        assert!(got.contains("<h1>hi</h1>\n"));
        assert!(got.contains("it's"));
        assert!(got.contains("caf\u{e9}"));
        assert!(got.contains("\u{1f600}"));
        assert!(got.contains("a\nb"));
    }

    #[test]
    fn script_is_escaped_or_dropped() {
        let got = render("<script>alert(1)</script>\n\n# hi");
        assert!(!got.contains("<script"));
    }

    #[test]
    fn link_query_string_and_alt_keep_one_ampersand() {
        let got = render("[x](https://a.com/?a=1&b=2) ![a & b](/media/a.png)");
        assert!(got.contains("href=\"https://a.com/?a=1&amp;b=2\""), "{got}");
        assert!(got.contains("alt=\"a &amp; b\""), "{got}");
        assert!(!got.contains("&amp;amp;"), "{got}");
    }

    #[test]
    fn relative_fragment_and_mailto_links_keep_href() {
        let got = render("[a](/other-slug) [b](#section) [c](mailto:me@x.com)");
        assert!(got.contains("href=\"/other-slug\""), "{got}");
        assert!(got.contains("href=\"#section\""), "{got}");
        assert!(got.contains("href=\"mailto:me@x.com\""), "{got}");
    }

    #[test]
    fn dangerous_links_lose_href() {
        for md in [
            "[a](javascript:alert(1))",
            "[a](JavaScript:alert(1))",
            "[a]( javascript:alert(1))",
            "[a](data:text/html,x)",
            "[a](//evil.com)",
            "[a](vbscript:x)",
            "<a href=\"jav&#x61;script:alert(1)\">a</a>",
            "<a href=\"/\t/evil.com\">a</a>",
            "<a href=\"/&#92;evil.com\">a</a>",
            "<a href=\"&#x6A;avascript&colon;alert(1)\">a</a>",
            "<a href=\"/&#9;/evil.com\">a</a>",
            "<a href=\"&#47;&#47;evil.com\">a</a>",
        ] {
            let got = render(md);
            assert!(!got.contains("href"), "{md} -> {got}");
        }
    }

    #[test]
    fn table_alignment_survives() {
        let got = render("| a | b | c |\n|:--|:-:|--:|\n| 1 | 2 | 3 |");
        assert!(got.contains("<th align=\"left\">a</th>"), "{got}");
        assert!(got.contains("<th align=\"center\">b</th>"), "{got}");
        assert!(got.contains("<td align=\"right\">3</td>"), "{got}");
        assert!(!got.contains("style"), "{got}");
    }

    #[test]
    fn images_load_lazily() {
        let got = render("![a](/media/a.png)");
        assert!(got.contains("loading=\"lazy\""), "{got}");
        assert!(got.contains("decoding=\"async\""), "{got}");
    }

    #[test]
    fn self_closing_foreign_tags_keep_later_text() {
        let got = render("icon <svg width=\"9\" height=\"9\"/> one\n\nlots of text\n\n<svg><path/></svg> two");
        assert!(got.contains("one"), "{got}");
        assert!(got.contains("lots of text"), "{got}");
        assert!(!got.contains("<svg"), "{got}");
        let got = render("a <embed src=\"x\"> b <iframe src=\"x\"/> c\n\nmore\n\n<iframe>x</iframe><embed></embed> d");
        assert!(got.contains(" b "), "{got}");
        assert!(got.contains("more"), "{got}");
        assert!(!got.contains("<embed") && !got.contains("<iframe"), "{got}");
    }
}
