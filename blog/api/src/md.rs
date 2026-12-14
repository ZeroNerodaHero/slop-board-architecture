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
    fn script_is_escaped_or_dropped() {
        let got = render("<script>alert(1)</script>\n\n# hi");
        assert!(!got.contains("<script"));
    }
}