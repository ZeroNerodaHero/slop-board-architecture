pub(crate) fn truthy(raw: Option<&str>) -> bool {
    raw.is_some_and(|v| {
        matches!(
            v.trim().to_ascii_lowercase().as_str(),
            "1" | "true" | "yes" | "on"
        )
    })
}

pub(crate) fn live_public_from(raw: Option<&str>) -> bool {
    match raw.map(|v| v.trim().to_ascii_lowercase()).as_deref() {
        None | Some("") => true,
        Some("0" | "false" | "no" | "off") => false,
        Some("1" | "true" | "yes" | "on") => true,
        _ => true,
    }
}

pub(crate) fn from_env() -> (bool, bool) {
    let live = live_public_from(std::env::var("LIVE_PUBLIC").ok().as_deref());
    let boards = truthy(std::env::var("BOARDS_ENABLED").ok().as_deref());
    if !live {
        log::info!(
            "LIVE_PUBLIC off: public live, go-live, destinations and the restream relay are hidden"
        );
    }
    if boards {
        log::info!("BOARDS_ENABLED: boards are on");
    }
    (live, boards)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn live_stays_public_until_it_is_turned_off() {
        assert!(live_public_from(None));
        assert!(live_public_from(Some("")));
        assert!(live_public_from(Some("1")));
        assert!(live_public_from(Some("true")));
        assert!(live_public_from(Some("maybe")));
        assert!(!live_public_from(Some("0")));
        assert!(!live_public_from(Some("false")));
        assert!(!live_public_from(Some("off")));
    }

    #[test]
    fn boards_stay_off_until_turned_on() {
        assert!(!truthy(None));
        assert!(!truthy(Some("")));
        assert!(!truthy(Some("0")));
        assert!(!truthy(Some("false")));
        assert!(truthy(Some("1")));
        assert!(truthy(Some("true")));
        assert!(truthy(Some("on")));
    }
}
