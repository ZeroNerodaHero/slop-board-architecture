pub(crate) fn clean(raw: &str) -> String {
    if blank(raw) {
        return String::new();
    }
    raw.chars().filter(|c| !stray_control(*c) && !is_override(*c)).collect()
}

pub(crate) fn blank(text: &str) -> bool {
    text.chars().all(|c| c.is_whitespace() || c.is_control() || draws_nothing(c))
}

pub(crate) fn reorders(c: char) -> bool {
    matches!(c, '\u{202A}'..='\u{202E}' | '\u{2066}'..='\u{2069}')
}

fn stray_control(c: char) -> bool {
    c.is_control() && !c.is_whitespace()
}

fn is_override(c: char) -> bool {
    matches!(c, '\u{202D}' | '\u{202E}')
}

fn draws_nothing(c: char) -> bool {
    matches!(
        c,
        '\u{00AD}'
            | '\u{034F}'
            | '\u{061C}'
            | '\u{115F}'..='\u{1160}'
            | '\u{17B4}'..='\u{17B5}'
            | '\u{180B}'..='\u{180F}'
            | '\u{200B}'..='\u{200F}'
            | '\u{202A}'..='\u{202E}'
            | '\u{2060}'..='\u{206F}'
            | '\u{2800}'
            | '\u{3164}'
            | '\u{FE00}'..='\u{FE0F}'
            | '\u{FEFF}'
            | '\u{FFA0}'
            | '\u{1D173}'..='\u{1D17A}'
            | '\u{E0000}'..='\u{E0FFF}'
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ordinary_text_is_kept_to_the_byte() {
        for text in [
            "  indented\n\n\n\n\n\n\tand far apart  \n",
            "windows\r\nlines\u{c}",
            "fn main() {\n\tlet a = \"x\";\n        b();\n}",
            "\u{1F468}\u{200D}\u{1F469}\u{200D}\u{1F467} \u{2764}\u{FE0F}",
            "\u{0645}\u{0631}\u{062D}\u{0628}\u{0627} \u{200F}(C++)\u{200E} \u{2067}\u{0628}\u{2069} \u{061C}5",
            "\u{05E9}\u{05B8}\u{05C1}\u{05DC}\u{05D5}\u{05B9}\u{05DD} \u{202B}\u{05D0}!\u{202C}",
            "\u{0645}\u{06CC}\u{200C}\u{062E}\u{0648}\u{0627}\u{0647}\u{0645}",
            "\u{1797}\u{17B6}\u{179F}\u{17B6}\u{200B}\u{1781}\u{17D2}\u{1798}\u{17C2}\u{179A}",
            "zu\u{00AD}sam\u{00AD}men",
            "e\u{0301}\u{0302}\u{0303}\u{0304}\u{0305}\u{0306}",
            "\u{28FF}\u{2800}\u{2800}\u{28FF}",
        ] {
            assert_eq!(clean(text), text);
        }
    }

    #[test]
    fn overrides_and_stray_controls_go() {
        assert_eq!(clean("normal \u{202E}gnp.exe rest \u{202D}of my line"), "normal gnp.exe rest of my line");
        assert_eq!(clean("a\0b\u{1b}c\u{7f}"), "abc");
    }

    #[test]
    fn text_that_shows_nothing_is_empty() {
        for text in ["", " \n\t", "\u{200B}", "\u{200D}\u{FEFF} \u{2060}", "\u{202E}\u{202C}", "\u{3164}\u{2800}\u{FFA0}", "\u{E0041}\u{FE0F}\0"] {
            assert_eq!(clean(text), "", "{text:?}");
        }
    }
}
