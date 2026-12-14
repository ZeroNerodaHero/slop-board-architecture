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
}