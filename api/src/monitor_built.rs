use std::collections::BTreeMap;
use std::sync::LazyLock;

use chrono::{DateTime, TimeDelta, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::monitor_git::Merge;

const LIST: &str = include_str!("monitor-built.json");
const KEEP_DAYS: i64 = 4;
const KEEP_LEAST: usize = 40;

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct List {
    checked: Checked,
    groups: Vec<Group>,
    entries: Vec<Entry>,
    removed: Vec<Removed>,
    words: Vec<Vec<String>>,
    #[serde(skip_serializing)]
    titles: BTreeMap<u32, String>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Checked {
    version: String,
    commit: String,
    date: String,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Group {
    id: String,
    name: String,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Entry {
    id: String,
    group: String,
    name: String,
    what: String,
    #[serde(rename = "where")]
    place: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    link: Option<String>,
    date: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pr: Option<u32>,
    how: Vec<String>,
    #[serde(default)]
    also: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    state: Option<State>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    note: Option<String>,
}

#[derive(Deserialize, Serialize, Clone, Copy, Debug, PartialEq)]
enum State {
    #[serde(rename = "off")]
    Off,
    #[serde(rename = "part off")]
    PartOff,
    #[serde(rename = "half built")]
    HalfBuilt,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Removed {
    id: String,
    name: String,
    what: String,
    date: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pr: Option<u32>,
    #[serde(default)]
    also: Vec<String>,
}

static BUILT: LazyLock<List> = LazyLock::new(|| serde_json::from_str(LIST).expect("api/src/monitor-built.json reads"));

static MARK: LazyLock<String> = LazyLock::new(|| {
    let sum = LIST.bytes().fold(0xcbf2_9ce4_8422_2325u64, |h, b| (h ^ u64::from(b)).wrapping_mul(0x0100_0000_01b3));
    format!("{sum:016x}")
});

pub(crate) fn mark() -> &'static str {
    &MARK
}

fn after(checked: &str, merged: &[Merge]) -> (usize, bool) {
    let place = merged.iter().position(|m| m.sha == checked);
    let since = &merged[..place.unwrap_or(merged.len())];
    (since.iter().filter(|m| m.pr.is_some()).count(), place.is_none())
}

pub(crate) fn answer(merged: &[Merge], at: Option<DateTime<Utc>>, now: DateTime<Utc>, whole: bool) -> Value {
    let list: &List = &BUILT;
    let oldest = (now - TimeDelta::days(KEEP_DAYS)).timestamp();
    let lately: Vec<Value> = merged
        .iter()
        .filter_map(|m| m.pr.map(|pr| (pr, m)))
        .enumerate()
        .take_while(|(i, (_, m))| *i < KEEP_LEAST || m.at >= oldest)
        .map(|(_, (pr, m))| {
            let title = list.titles.get(&pr).unwrap_or(&m.title);
            json!({ "pr": pr, "title": title, "at": DateTime::from_timestamp(m.at, 0), "version": m.version })
        })
        .collect();
    let (n, more) = after(&list.checked.commit, merged);
    let mut out = json!({ "mark": mark(), "merges": lately, "merges_at": at, "after": (!merged.is_empty()).then_some(n), "after_more": more && !merged.is_empty() });
    if whole {
        out["list"] = json!(list);
    }
    out
}

#[cfg(test)]
mod tests {
    use std::collections::{BTreeSet, HashSet};

    use super::*;

    fn merge(n: u32, title: &str, at: i64) -> Merge {
        Merge { sha: format!("{n:040x}"), pr: (n > 0).then_some(n), title: title.into(), at, version: None }
    }

    fn day(s: &str) -> bool {
        chrono::NaiveDate::parse_from_str(s, "%Y-%m-%d").is_ok() && s.len() == 10
    }

    fn texts() -> Vec<(String, String)> {
        let l: &List = &BUILT;
        let mut out = vec![];
        for e in &l.entries {
            for t in [&e.name, &e.what, &e.place].into_iter().chain(&e.how).chain(&e.also).chain(&e.note) {
                out.push((e.id.clone(), t.clone()));
            }
        }
        for r in &l.removed {
            for t in [&r.name, &r.what].into_iter().chain(&r.also) {
                out.push((r.id.clone(), t.clone()));
            }
        }
        out.extend(l.titles.iter().map(|(n, t)| (format!("title {n}"), t.clone())));
        out
    }

    #[test]
    fn every_line_is_whole_and_sits_in_a_group() {
        let l: &List = &BUILT;
        let groups: BTreeSet<&str> = l.groups.iter().map(|g| g.id.as_str()).collect();
        assert_eq!(groups.len(), l.groups.len());
        let mut ids = HashSet::new();
        for e in &l.entries {
            assert!(ids.insert(&e.id), "{} is there twice", e.id);
            assert!(groups.contains(e.group.as_str()), "{} is in {}", e.id, e.group);
            assert!(day(&e.date), "{} went live on {}", e.id, e.date);
            assert!((2..=4).contains(&e.how.len()), "{} has {} sentences on how it works", e.id, e.how.len());
            assert!(!e.name.is_empty() && !e.place.is_empty() && e.what.ends_with('.'), "{}", e.id);
            assert_eq!(e.state.is_some(), e.note.is_some(), "{} needs a state and a note together", e.id);
            assert!(e.link.as_deref().is_none_or(|u| u.starts_with("https://") && u.split('/').nth(2).is_some_and(|h| h == "github.com" || h == "nodentity.xyz" || h.ends_with(".nodentity.xyz"))), "{} links to {:?}", e.id, e.link);
        }
        for r in &l.removed {
            assert!(ids.insert(&r.id), "{} is there twice", r.id);
            assert!(day(&r.date), "{} was removed on {}", r.id, r.date);
        }
        for g in &l.groups {
            assert!(l.entries.iter().any(|e| e.group == g.id), "{} is empty", g.id);
        }
        assert!(day(&l.checked.date) && crate::release::tag_ok(&l.checked.version));
        assert!(l.checked.commit.len() == 40 && l.checked.commit.bytes().all(|b| b.is_ascii_hexdigit()));
    }

    #[test]
    fn nothing_private_is_in_the_list() {
        for (id, t) in texts() {
            for word in t.split(|c: char| c.is_whitespace() || matches!(c, ',' | '(' | ')' | '"' | ';')) {
                let bare = word.trim_matches(|c: char| !c.is_ascii_alphanumeric());
                assert!(bare.parse::<std::net::IpAddr>().is_err(), "{id} has an address: {bare}");
                assert!(!(bare.contains('@') && bare.contains('.')), "{id} has an email: {bare}");
            }
            for bad in ["localhost", "ssh ", "_TOKEN", "_SECRET", "_KEY", "\u{2014}", "\u{201c}", "\u{2019}"] {
                assert!(!t.contains(bad), "{id} has {bad:?}: {t}");
            }
        }
    }

    #[test]
    fn merges_after_the_checked_version_are_counted() {
        let l: &List = &BUILT;
        let checked = Merge { sha: l.checked.commit.clone(), ..merge(7, "checked", 100) };
        let merged = [merge(9, "nine", 130), Merge { pr: None, ..merge(8, "no number", 120) }, merge(8, "eight", 110), checked, merge(6, "six", 90)];
        assert_eq!(after(&l.checked.commit, &merged), (2, false));
        assert_eq!(after("not there", &merged), (4, true));
        let now = DateTime::from_timestamp(200, 0).unwrap();
        let v = answer(&merged, Some(now), now, true);
        assert_eq!((v["after"].as_u64(), v["after_more"].as_bool()), (Some(2), Some(false)));
        assert_eq!(v["merges"].as_array().unwrap().iter().map(|m| m["pr"].as_u64().unwrap()).collect::<Vec<_>>(), [9, 8, 7, 6]);
        assert_eq!(v["list"]["entries"].as_array().unwrap().len(), l.entries.len());
        assert!(v["list"]["titles"].is_null());
        let v = answer(&[], None, now, false);
        assert!(v["after"].is_null() && v["list"].is_null() && v["merges"] == json!([]) && v["after_more"] == json!(false));
    }

    #[test]
    fn old_merges_are_left_out_and_a_quiet_week_still_shows_some() {
        let now = DateTime::from_timestamp(100 * 86400, 0).unwrap();
        let busy: Vec<Merge> = (1..=300).rev().map(|n| merge(n, "m", now.timestamp() - i64::from(300 - n) * 3600)).collect();
        assert_eq!(answer(&busy, None, now, false)["merges"].as_array().unwrap().len(), 24 * KEEP_DAYS as usize + 1);
        let quiet: Vec<Merge> = (1..=60).rev().map(|n| merge(n, "m", 1000 + i64::from(n))).collect();
        assert_eq!(answer(&quiet, None, now, false)["merges"].as_array().unwrap().len(), KEEP_LEAST);
    }

    #[test]
    fn a_plain_title_takes_the_place_of_the_merged_one() {
        let l: &List = &BUILT;
        let (n, plain) = l.titles.iter().next().unwrap();
        let v = answer(&[merge(*n, "api: something technical", 5)], None, Utc::now(), false);
        assert_eq!(v["merges"][0]["title"].as_str(), Some(plain.as_str()));
    }
}
