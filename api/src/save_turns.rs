use std::collections::{BTreeMap, HashMap};

use axum::http::StatusCode;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::ApiError;

pub(crate) const LEFT: &str = "changed somewhere else";
pub(crate) const LEFT_CODE: &str = "save_left";
const KEPT_SECS: i64 = 3600;
const NAME: &str = "name";
const SEERS: &str = "seers";
const SEERS_BY_ROLE: &str = "seers_by_role";
const FIELDS_KEPT: usize = 256;
pub(crate) const NAME_SEQ_SQL: &str = "COALESCE(NULLIF((c.save_turns#>>'{fields,name,at}')::bigint, 0), (c.save_turns->>'name_gone')::bigint, (c.save_turns->>'gone')::bigint, 0)";
const PRESSES_PER_ACCOUNT: usize = 64;
const ACCOUNT_CHARS: usize = 16;
const PAGE_CHARS: usize = 16;
const PAGE_BYTES_READ: usize = 64;
const PAGES_BEFORE: usize = 8;
const MAKERS_KEPT: usize = PAGES_BEFORE + 1;

#[derive(Clone, Debug, Deserialize)]
pub(crate) struct Press {
    n: i64,
    #[serde(default)]
    seen: Option<i64>,
    #[serde(default)]
    after: Vec<(String, i64)>,
}

#[derive(Clone, Debug, Deserialize)]
pub(crate) struct Turn {
    page: String,
    #[serde(flatten)]
    press: Press,
    #[serde(default)]
    parts: HashMap<String, Press>,
}

impl Turn {
    fn press(&self, part: &str) -> &Press {
        self.parts.get(part).unwrap_or(&self.press)
    }
}

pub(crate) type By<'a> = Option<(Uuid, &'a Turn)>;

pub(crate) fn by(who: Uuid, turn: &Option<Turn>) -> By<'_> {
    turn.as_ref().map(|turn| (who, turn))
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum Now {
    Same,
    PartSame,
    Beside,
    Other,
    Unheard,
}

pub(crate) fn now_is(same: bool) -> Now {
    if same {
        Now::Same
    } else {
        Now::Other
    }
}

pub(crate) fn part_is(part: bool, same: bool) -> Now {
    if part && same {
        Now::PartSame
    } else {
        now_is(same)
    }
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum Way {
    Write,
    Stored,
    Left,
}

#[derive(Default, Serialize, Deserialize)]
struct Field {
    #[serde(default)]
    at: i64,
    #[serde(default)]
    secs: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    by: Option<String>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pages: BTreeMap<String, (i64, i64)>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    rest: Option<i64>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    made: BTreeMap<String, i64>,
}

impl Field {
    fn makers(&self, changed_at: i64) -> (i64, BTreeMap<String, i64>) {
        match (self.rest, &self.by) {
            (Some(rest), _) => (rest, self.made.clone()),
            (None, Some(by)) => (if self.at == 0 { 0 } else { self.at - 1 }, BTreeMap::from([(by.clone(), changed_at)])),
            _ => (changed_at, BTreeMap::new()),
        }
    }

    fn made_by(&mut self, page: Option<&String>, before: i64, at: i64) {
        let (mut rest, mut made) = self.makers(before);
        match page {
            Some(page) => _ = made.insert(page.clone(), at),
            None => rest = at,
        }
        while made.len() > MAKERS_KEPT {
            if let Some((page, at)) = made.iter().min_by_key(|(_, at)| **at).map(|(page, at)| (page.clone(), *at)) {
                rest = rest.max(at);
                made.remove(&page);
            }
        }
        made.retain(|_, at| *at > rest);
        (self.rest, self.made) = (Some(rest), made);
    }
}

#[derive(Default, Serialize, Deserialize)]
pub(crate) struct Book {
    #[serde(default)]
    seq: i64,
    #[serde(default)]
    gone: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    name_gone: Option<i64>,
    #[serde(default)]
    fields: BTreeMap<String, Field>,
    #[serde(skip)]
    dirty: bool,
    #[serde(skip)]
    of_channel: bool,
}

pub(crate) fn left() -> ApiError {
    ApiError::new(StatusCode::CONFLICT, LEFT).code(LEFT_CODE)
}

fn page_key(who: Uuid, page: &str) -> String {
    let short = |bytes: &[u8], chars: usize| crate::boards::hex_of(&Sha256::digest(bytes))[..chars].to_owned();
    short(who.as_bytes(), ACCOUNT_CHARS) + &short(&[who.as_bytes(), &page.as_bytes()[..page.len().min(PAGE_BYTES_READ)]].concat(), PAGE_CHARS)
}

impl Book {
    pub(crate) fn of(stored: Value) -> Self {
        serde_json::from_value(stored).unwrap_or_default()
    }

    pub(crate) fn seq(&self) -> i64 {
        self.seq
    }

    pub(crate) fn asks(&mut self, field: &str, by: By<'_>, now: Now) -> Way {
        self.asks_part(field, "", by, now)
    }

    pub(crate) fn asks_part(&mut self, field: &str, part: &str, by: By<'_>, now: Now) -> Way {
        self.asks_at(field, part, by, now, chrono::Utc::now().timestamp())
    }

    fn asks_at(&mut self, field: &str, part: &str, by: By<'_>, now: Now, secs: i64) -> Way {
        let mine = by.map(|(who, turn)| (page_key(who, &turn.page), turn.press(part)));
        let kept = self.fields.get(field);
        let by_role = self.fields.get(SEERS_BY_ROLE).filter(|_| field == SEERS);
        let changed_at = self.changed_at(field);
        let lost = by.zip(mine.as_ref()).is_some_and(|((who, _), (page, press))| {
            let newest = |page: &str| kept.and_then(|kept| kept.pages.get(page)).map(|(n, _)| *n);
            let last = |page: &str| newest(page).max(by_role.and_then(|kept| kept.pages.get(page)).map(|(n, _)| *n));
            let mine = |by: &String| by == page || press.after.iter().take(PAGES_BEFORE).any(|(old, n)| page_key(who, old) == *by && last(by).is_some_and(|last| last <= *n));
            let spent = newest(page).is_some_and(|n| n >= press.n);
            let moved = press.seen.is_some_and(|seen| match kept {
                Some(kept) if field == SEERS => {
                    let (rest, made) = kept.makers(changed_at);
                    rest > seen || made.iter().any(|(by, at)| *at > seen && !mine(by))
                }
                _ => changed_at > seen && !kept.and_then(|kept| kept.by.as_ref()).is_some_and(mine),
            });
            let unknown = match kept {
                Some(kept) if kept.by.is_some() || (kept.at > 0 && kept.rest.is_some()) => 0,
                Some(kept) => kept.rest.unwrap_or(changed_at),
                None => changed_at,
            };
            let fits = now == Now::Beside && press.seen.is_some_and(|seen| seen >= unknown);
            spent || (moved && !fits)
        });
        let changes = !lost && matches!(now, Now::Beside | Now::Other);
        if changes || mine.is_some() {
            self.dirty = true;
            let kept = self.fields.entry(field.to_owned()).or_insert_with(|| Field { at: changed_at, ..Field::default() });
            kept.secs = secs;
            if changes {
                self.seq += 1;
                if field == SEERS {
                    kept.made_by(mine.as_ref().map(|(page, _)| page), changed_at, self.seq);
                }
                kept.at = self.seq;
            }
            let first_noted = !changes && !lost && now == Now::Same && kept.by.is_none();
            if changes || first_noted {
                kept.by = mine.as_ref().map(|(page, _)| page.clone());
            }
            if first_noted && field == SEERS && kept.at > 0 {
                (kept.rest, kept.made) = (Some(0), kept.by.iter().map(|page| (page.clone(), kept.at)).collect());
            }
            if let Some((page, press)) = mine {
                let spent = kept.pages.get(&page).map_or(press.n, |(n, _)| press.n.max(*n));
                kept.pages.insert(page, (spent, kept.secs));
            }
        }
        match (lost, now) {
            (false, _) => Way::Write,
            (true, Now::Same | Now::PartSame) => Way::Stored,
            (true, _) => Way::Left,
        }
    }

    pub(crate) fn seers_changed(&mut self, by: By<'_>) {
        let changed_at = self.changed_at(SEERS);
        let secs = chrono::Utc::now().timestamp();
        let page = by.map(|(who, turn)| page_key(who, &turn.page));
        self.dirty = true;
        self.seq += 1;
        let kept = self.fields.entry(SEERS.to_owned()).or_default();
        kept.made_by(page.as_ref(), changed_at, self.seq);
        (kept.at, kept.secs, kept.by) = (self.seq, secs, page.clone());
        if let Some((page, (_, turn))) = page.zip(by) {
            let pressed = self.fields.entry(SEERS_BY_ROLE.to_owned()).or_default();
            pressed.secs = secs;
            let last = pressed.pages.get(&page).map_or(turn.press.n, |(n, _)| turn.press.n.max(*n));
            pressed.pages.insert(page, (last, secs));
        }
    }

    fn changed_at(&self, field: &str) -> i64 {
        self.fields.get(field).map(|kept| kept.at).filter(|at| *at > 0).unwrap_or_else(|| self.gone_of(field))
    }

    fn gone_of(&self, field: &str) -> i64 {
        self.name_gone.filter(|_| field == NAME).unwrap_or(self.gone)
    }

    fn forgets(&mut self, field: &str, at: i64) {
        let name_gone = self.gone_of(NAME);
        if self.of_channel && !self.fields.contains_key(SEERS) {
            self.fields.insert(SEERS.to_owned(), Field { rest: Some(self.gone), ..Field::default() });
        }
        if at > self.gone || field == NAME {
            self.name_gone = Some(if field == NAME { name_gone.max(at) } else { name_gone });
        }
        self.gone = self.gone.max(at);
    }

    fn prune(&mut self, secs: i64) {
        let old = |at: i64| at < secs - KEPT_SECS;
        let makers: Vec<String> = self.fields.get(SEERS).filter(|_| self.of_channel).map(|seers| seers.made.keys().chain(&seers.by).cloned().collect()).unwrap_or_default();
        for (name, field) in &mut self.fields {
            field.pages.retain(|page, (_, at)| !old(*at) || (name == SEERS_BY_ROLE && makers.contains(page)));
        }
        let is_kept = |name: &str, field: &Field| name == SEERS_BY_ROLE && field.pages.keys().any(|page| makers.contains(page));
        let forgotten: Vec<(String, i64)> = self.fields.iter().filter(|(name, field)| old(field.secs) && !is_kept(name, field)).map(|(name, field)| (name.clone(), field.at)).collect();
        for (name, at) in forgotten {
            self.forgets(&name, at);
            if !self.of_channel || name != SEERS {
                self.fields.remove(&name);
            }
        }
        let mut presses: HashMap<String, Vec<(i64, String, String)>> = HashMap::new();
        for (name, field) in &self.fields {
            for (page, (_, at)) in &field.pages {
                presses.entry(page.chars().take(ACCOUNT_CHARS).collect()).or_default().push((*at, name.clone(), page.clone()));
            }
        }
        for mut mine in presses.into_values().filter(|mine| mine.len() > PRESSES_PER_ACCOUNT) {
            mine.sort_by_key(|(at, ..)| std::cmp::Reverse(*at));
            for (_, name, page) in mine.drain(PRESSES_PER_ACCOUNT..) {
                if let Some(field) = self.fields.get_mut(&name) {
                    field.pages.remove(&page);
                }
            }
        }
        if self.fields.len() > FIELDS_KEPT {
            let mut ages: Vec<(i64, i64, String)> = self.fields.iter().map(|(name, field)| (field.secs, field.at, name.clone())).collect();
            ages.sort_by(|a, b| b.cmp(a));
            for (_, at, name) in ages.drain(FIELDS_KEPT..) {
                self.forgets(&name, at);
                self.fields.remove(&name);
            }
        }
    }

    pub(crate) fn changed(&mut self) -> Option<Value> {
        if !std::mem::take(&mut self.dirty) {
            return None;
        }
        self.prune(chrono::Utc::now().timestamp());
        serde_json::to_value(&*self).ok()
    }

    pub(crate) async fn keep_in_group(&mut self, tx: &mut sqlx::PgConnection, group: &str) -> Result<(), sqlx::Error> {
        if let Some(book) = self.changed() {
            sqlx::query("UPDATE groups SET save_turns = $2 WHERE name = $1").bind(group).bind(book).execute(tx).await?;
        }
        Ok(())
    }

    pub(crate) async fn keep_in_channel(&mut self, tx: &mut sqlx::PgConnection, channel: Uuid) -> Result<(), sqlx::Error> {
        if let Some(book) = self.changed() {
            sqlx::query("UPDATE channels SET save_turns = $2 WHERE uid = $1").bind(channel).bind(book).execute(tx).await?;
        }
        Ok(())
    }
}

pub(crate) async fn of_group(tx: &mut sqlx::PgConnection, group: &str) -> Result<Book, sqlx::Error> {
    let stored: Option<Value> = sqlx::query_scalar("SELECT save_turns FROM groups WHERE name = $1 FOR NO KEY UPDATE").bind(group).fetch_optional(tx).await?;
    Ok(stored.map(Book::of).unwrap_or_default())
}

pub(crate) async fn of_channel(tx: &mut sqlx::PgConnection, channel: Uuid) -> Result<Option<(String, i32, Book)>, sqlx::Error> {
    let stored: Option<(String, i32, Value)> =
        sqlx::query_as("SELECT name, cooldown, save_turns FROM channels WHERE uid = $1 FOR NO KEY UPDATE").bind(channel).fetch_optional(tx).await?;
    Ok(stored.map(|(name, cooldown, book)| (name, cooldown, Book { of_channel: true, ..Book::of(book) })))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn turn(page: &str, n: i64) -> Turn {
        serde_json::from_value(json!({ "page": page, "n": n })).unwrap()
    }

    #[test]
    fn a_book_that_cannot_be_read_is_an_empty_one() {
        for odd in [json!({}), json!([]), json!({ "seq": "x" }), json!({ "fields": 7 }), Value::Null] {
            let mut book = Book::of(odd);
            assert_eq!(book.asks("about", None, Now::Other), Way::Write);
            assert!(book.seq() > 0);
        }
    }

    #[test]
    fn the_counter_only_goes_up_and_only_with_a_change() {
        let mut book = Book::default();
        for (secs, now, want) in [(50, Now::Other, 1), (40, Now::Other, 2), (60, Now::Same, 2), (60, Now::Unheard, 2), (70, Now::Other, 3)] {
            book.asks_at("about", "", None, now, secs);
            assert_eq!(book.seq(), want);
        }
    }

    #[test]
    fn an_account_pushes_out_only_its_own_presses() {
        let (ann, moss) = (Uuid::from_u128(1), Uuid::from_u128(2));
        let mut book = Book::default();
        let first = turn("p", 9);
        let now = chrono::Utc::now().timestamp();
        book.asks_at("about", "", Some((ann, &first)), Now::Other, now - 5);
        for i in 0..200 {
            let other = turn(&format!("page {i}"), 1);
            book.asks_at("about", "", Some((moss, &other)), Now::Other, now);
        }
        let stored = Book::of(book.changed().unwrap());
        assert_eq!(stored.fields["about"].pages.len(), 1 + PRESSES_PER_ACCOUNT);
        let mut stored = stored;
        let older = turn("p", 8);
        assert_eq!(stored.asks("about", Some((ann, &older)), Now::Other), Way::Left);
    }

    #[test]
    fn a_book_is_kept_small_and_for_an_hour() {
        let mut book = Book::default();
        let now = chrono::Utc::now().timestamp();
        let press = turn("p", 1);
        book.asks_at("old", "", Some((Uuid::nil(), &press)), Now::Other, now - KEPT_SECS - 5);
        for i in 0..2 * FIELDS_KEPT {
            book.asks_at(&format!("ban:{i}"), "", None, Now::Other, now + i as i64);
        }
        let seq = book.seq();
        let stored = Book::of(book.changed().unwrap());
        assert_eq!((stored.fields.len(), stored.fields.contains_key("old"), stored.seq), (FIELDS_KEPT, false, seq));
        assert!(stored.fields.contains_key(&format!("ban:{}", 2 * FIELDS_KEPT - 1)), "the newest stay");
        assert!(book.changed().is_none(), "it is written once");
    }

    #[test]
    fn a_change_that_is_no_longer_kept_still_counts_for_who_had_not_seen_it() {
        let (ann, moss) = (Uuid::from_u128(1), Uuid::from_u128(2));
        let now = chrono::Utc::now().timestamp();
        let late = |seen: i64| -> Turn { serde_json::from_value(json!({ "page": "p", "n": 1, "seen": seen })).unwrap() };
        for crowded in [true, false] {
            let mut book = Book::default();
            let theirs = turn("q", 1);
            book.asks_at("about", "", Some((moss, &theirs)), Now::Other, now - if crowded { 5 } else { KEPT_SECS + 5 });
            let at = book.seq();
            for i in 0..if crowded { FIELDS_KEPT } else { 1 } {
                book.asks_at(&format!("ban:{i}"), "", None, Now::Other, now);
            }
            let mut stored = Book::of(book.changed().unwrap());
            assert!(!stored.fields.contains_key("about"));
            assert_eq!(stored.asks("about", Some((ann, &late(at - 1))), Now::Other), Way::Left);
            let other: Turn = serde_json::from_value(json!({ "page": "r", "n": 1, "seen": at - 1 })).unwrap();
            assert_eq!(stored.asks("about", Some((ann, &other)), Now::Other), Way::Left, "a press that was left does not make it forgotten");
            assert_eq!(stored.asks("about", Some((moss, &late(at))), Now::Other), Way::Write);
        }
    }

    #[test]
    fn a_name_is_judged_by_its_own_last_change_alone() {
        let (ann, moss) = (Uuid::from_u128(1), Uuid::from_u128(2));
        let now = chrono::Utc::now().timestamp();
        let sees = |page: &str, seen: i64| -> Turn { serde_json::from_value(json!({ "page": page, "n": 1, "seen": seen })).unwrap() };
        for crowded in [true, false] {
            let forgets = |book: &mut Book, field: &str| {
                let secs = if crowded { now - 9 } else { now - KEPT_SECS - 5 };
                book.asks_at(field, "", Some((moss, &turn("q", 1))), Now::Other, secs);
                let at = book.seq();
                for i in 0..if crowded { FIELDS_KEPT + 1 } else { 1 } {
                    book.asks_at(&format!("ban:{i}"), "", None, Now::Other, now);
                }
                *book = Book::of(book.changed().unwrap());
                at
            };
            for asked_before in [false, true] {
                let mut book = Book::default();
                if asked_before {
                    book.asks_at("name", "", Some((moss, &turn("z", 1))), Now::Same, now);
                }
                forgets(&mut book, "about");
                forgets(&mut book, "color");
                assert_eq!(book.asks("about", Some((ann, &sees("p", 0))), Now::Other), Way::Left, "another field is judged by what was forgotten");
                assert_eq!(book.asks("name", Some((ann, &sees("p", 0))), Now::Other), Way::Write, "nobody changed the name");
            }
            let mut book = Book::default();
            let at = forgets(&mut book, "name");
            assert_eq!(book.asks("name", Some((ann, &sees("p", at - 1))), Now::Other), Way::Left, "who had not seen the last rename is still held back");
            assert_eq!(book.asks("name", Some((ann, &sees("r", at))), Now::Other), Way::Write);
            let mut book = Book::of(json!({ "seq": 9, "gone": 9 }));
            forgets(&mut book, "about");
            assert_eq!(book.asks("name", Some((ann, &sees("p", 8))), Now::Other), Way::Left, "what was forgotten before may have been the name");
            assert_eq!(book.asks("name", Some((ann, &sees("r", 9))), Now::Other), Way::Write, "what was forgotten since was not the name");
        }
    }

    #[test]
    fn asking_for_what_is_stored_does_not_make_a_forgotten_change_unseen() {
        let (ann, moss) = (Uuid::from_u128(1), Uuid::from_u128(2));
        let mut book = Book::of(json!({ "seq": 5, "gone": 4, "fields": { "color": { "at": 5, "secs": i64::MAX } } }));
        let late = |page: &str, seen: i64| -> Turn { serde_json::from_value(json!({ "page": page, "n": 1, "seen": seen })).unwrap() };
        assert_eq!(book.asks("about", Some((ann, &turn("p", 1))), Now::Same), Way::Write);
        let mut stored = Book::of(book.changed().unwrap());
        assert_eq!(stored.asks("about", Some((moss, &late("q", 3))), Now::Other), Way::Left);
        assert_eq!(stored.asks("about", Some((moss, &late("r", 4))), Now::Other), Way::Write);
        assert_eq!(stored.seq(), 6);
    }

    #[test]
    fn a_page_that_was_answered_can_save_again_though_an_older_change_is_forgotten() {
        let (ann, moss) = (Uuid::from_u128(1), Uuid::from_u128(2));
        let late = |page: &str, n: i64| -> Turn { serde_json::from_value(json!({ "page": page, "n": n, "seen": 10 })).unwrap() };
        for about in [json!({}), json!({ "about": { "at": 0, "secs": i64::MAX } })] {
            let mut fields = json!({ "color": { "at": 11, "secs": i64::MAX } });
            fields.as_object_mut().unwrap().extend(about.as_object().unwrap().clone());
            let mut book = Book::of(json!({ "seq": 11, "gone": 11, "fields": fields }));
            assert_eq!(book.asks("about", Some((ann, &turn("p", 1))), Now::Same), Way::Write);
            let mut stored = Book::of(book.changed().unwrap());
            assert_eq!(stored.asks("about", Some((moss, &late("q", 1))), Now::Other), Way::Left, "who had not seen the forgotten change is still held back");
            assert_eq!(stored.asks("about", Some((ann, &late("p", 2))), Now::Other), Way::Write);
            assert_eq!(stored.asks("about", Some((moss, &late("q", 2))), Now::Other), Way::Left);
            assert_eq!(stored.asks("about", Some((moss, &turn("q", 3))), Now::Other), Way::Write);
            assert_eq!(stored.asks("about", Some((ann, &late("p", 3))), Now::Other), Way::Left, "a change by somebody else after it still counts");
        }
    }

    #[test]
    fn a_save_that_does_not_say_all_that_is_stored_opens_nothing_for_its_page() {
        let (ann, moss) = (Uuid::from_u128(1), Uuid::from_u128(2));
        let late: Turn = serde_json::from_value(json!({ "page": "p", "n": 2, "seen": 10 })).unwrap();
        for now in [Now::PartSame, Now::Unheard] {
            let mut book = Book::of(json!({ "seq": 11, "gone": 11, "fields": { "color": { "at": 11, "secs": i64::MAX } } }));
            assert_eq!(book.asks("seers", Some((ann, &turn("p", 1))), now), Way::Write);
            assert_eq!(book.asks("seers", Some((moss, &turn("q", 1))), now), Way::Write);
            assert_eq!(book.asks("seers", Some((ann, &late)), Now::Other), Way::Left);
        }
        let mut book = Book::of(json!({ "seq": 11, "gone": 11 }));
        assert_eq!(book.asks("seers", Some((ann, &late)), Now::PartSame), Way::Stored);
    }

    #[test]
    fn a_stored_number_of_0_is_read_as_the_highest_that_is_forgotten() {
        let who = Uuid::from_u128(1);
        let late = |page: &str, seen: i64| -> Turn { serde_json::from_value(json!({ "page": page, "n": 1, "seen": seen })).unwrap() };
        for (gone, seen, want) in [(4, 3, Way::Left), (4, 4, Way::Write), (0, 0, Way::Write)] {
            let mut book = Book::of(json!({ "seq": 5, "gone": gone, "fields": { "about": { "at": 0, "secs": 0 } } }));
            assert_eq!(book.asks("about", Some((who, &late("p", seen))), Now::Other), want);
            if want == Way::Left {
                assert_eq!(book.asks("about", Some((who, &late("q", seen))), Now::Other), want, "a save that was left does not open it");
            }
        }
    }

    fn says(page: &str, n: i64, seen: i64, after: Value) -> Turn {
        serde_json::from_value(json!({ "page": page, "n": n, "seen": seen, "after": after })).unwrap()
    }

    fn as_an_older_api_writes_it(book: &mut Book) -> Book {
        let mut stored = book.changed().unwrap();
        for field in stored["fields"].as_object_mut().unwrap().values_mut() {
            field.as_object_mut().unwrap().retain(|key, _| ["at", "secs", "by", "pages"].contains(&key.as_str()));
        }
        Book::of(stored)
    }

    #[test]
    fn a_late_first_save_does_not_hide_what_somebody_else_changed_before_it() {
        let (ann, moss) = (Uuid::from_u128(1), Uuid::from_u128(2));
        let theirs = turn("q", 1);
        for by in [Some((moss, &theirs)), None] {
            let mut book = Book::default();
            book.asks("seers", by, Now::Other);
            assert_eq!(book.asks("seers", Some((ann, &turn("p", 1))), Now::Other), Way::Write, "a first save is written whenever it comes");
            let mut book = Book::of(book.changed().unwrap());
            assert_eq!(book.asks("seers", Some((ann, &says("p", 2, 0, json!([])))), Now::Other), Way::Left);
            assert_eq!(book.asks("seers", Some((ann, &says("new", 1, 0, json!([["p", 2]])))), Now::Other), Way::Left, "after a reload too");
            assert_eq!(book.asks("seers", Some((ann, &says("p", 3, 1, json!([])))), Now::Other), Way::Write, "who had seen that change is not held back by her own");
        }
    }

    #[test]
    fn saves_of_one_person_in_a_row_are_all_written() {
        let (ann, moss) = (Uuid::from_u128(1), Uuid::from_u128(2));
        let mut book = Book::default();
        book.asks("seers", Some((moss, &turn("q", 1))), Now::Other);
        assert_eq!(book.asks("seers", Some((ann, &turn("p", 1))), Now::Other), Way::Write);
        for n in 2..5 {
            book = Book::of(book.changed().unwrap());
            assert_eq!(book.asks("seers", Some((ann, &says("p", n, 1, json!([])))), Now::Other), Way::Write, "press {n}");
        }
        let after = json!([["p", 4]]);
        for n in 1..4 {
            book = Book::of(book.changed().unwrap());
            assert_eq!(book.asks("seers", Some((ann, &says("new", n, 1, after.clone()))), Now::Other), Way::Write, "press {n} after a reload");
        }
        assert_eq!(book.asks("seers", Some((ann, &says("tab", 1, 1, json!([])))), Now::Other), Way::Left, "a page that names none before it");
    }

    #[test]
    fn a_row_of_reloads_is_still_one_person() {
        let (ann, moss) = (Uuid::from_u128(1), Uuid::from_u128(2));
        for theirs in [false, true] {
            let mut book = Book::default();
            if theirs {
                book.asks("seers", Some((moss, &turn("q", 1))), Now::Other);
            }
            let pages: Vec<Value> = (0..PAGES_BEFORE).map(|i| json!([format!("page {i}"), 1])).collect();
            for i in 0..PAGES_BEFORE {
                assert_eq!(book.asks("seers", Some((ann, &turn(&format!("page {i}"), 1))), Now::Other), Way::Write);
            }
            let want = if theirs { Way::Left } else { Way::Write };
            assert_eq!(book.asks("seers", Some((ann, &says("new", 1, 0, json!(pages)))), Now::Other), want);
            for i in 0..50 {
                book.asks("seers", Some((ann, &turn(&format!("other {i}"), 1))), Now::Other);
            }
            assert!(book.fields["seers"].made.len() <= MAKERS_KEPT);
        }
    }

    #[test]
    fn a_book_an_older_api_wrote_excuses_nobody_it_cannot_name() {
        let (ann, moss) = (Uuid::from_u128(1), Uuid::from_u128(2));
        let late = |n: i64, seen: i64| says("p", n, seen, json!([]));
        for older in 0..3 {
            let mut book = Book::default();
            book.asks("seers", Some((moss, &turn("q", 1))), Now::Other);
            if older == 0 {
                book = as_an_older_api_writes_it(&mut book);
            }
            book.asks("seers", Some((ann, &turn("p", 1))), Now::Other);
            if older == 1 {
                book = as_an_older_api_writes_it(&mut book);
            }
            if older == 2 {
                book.asks("cooldown", Some((moss, &turn("q", 2))), Now::Other);
                book = as_an_older_api_writes_it(&mut book);
            }
            assert_eq!(book.asks("seers", Some((ann, &turn("p", 2))), Now::Same), Way::Write);
            assert_eq!(book.asks("seers", Some((ann, &late(3, 0))), Now::Other), Way::Left, "{older}: his change is not forgotten");
            let seen = book.seq();
            assert_eq!(book.asks("seers", Some((ann, &turn("p", 4))), Now::Other), Way::Write, "{older}");
            assert_eq!(book.asks("seers", Some((ann, &late(5, seen))), Now::Other), Way::Write, "{older}: from the next change on it is known again");
        }
    }

    #[test]
    fn two_saves_in_a_row_are_written_when_an_older_api_wrote_the_first() {
        let ann = Uuid::from_u128(1);
        for between in [false, true] {
            let mut book = Book::default();
            book.asks("cooldown", None, Now::Other);
            let seen = book.seq();
            book.asks("seers", Some((ann, &turn("p", 1))), Now::Other);
            if between {
                book.asks("cooldown", None, Now::Other);
            }
            book = as_an_older_api_writes_it(&mut book);
            assert_eq!(book.asks("seers", Some((ann, &says("p", 2, seen, json!([])))), Now::Other), Way::Write);
        }
    }

    #[test]
    fn a_role_that_changes_who_sees_a_channel_counts_for_the_page_it_names() {
        let (ann, moss) = (Uuid::from_u128(1), Uuid::from_u128(2));
        for start in [json!({}), json!({ "seq": 7, "gone": 7 }), json!({ "seq": 9, "gone": 4, "fields": { "seers": { "at": 8, "secs": i64::MAX } } })] {
            for (older, named) in [(false, true), (false, false), (true, true), (true, false)] {
                let what = format!("{start}, an older api wrote it after {older}, the page is named {named}");
                let mut book = Book::of(start.clone());
                let seen = book.seq();
                let pressed = turn("q", 6);
                book.seers_changed(named.then_some((moss, &pressed)));
                assert_eq!(book.seq(), seen + 1, "{what}");
                let stored = if older { as_an_older_api_writes_it(&mut book) } else { Book::of(book.changed().unwrap()) };
                let asks = |who: Uuid, turn: Turn| Book::of(serde_json::to_value(&stored).unwrap()).asks("seers", Some((who, &turn)), Now::Other);
                assert_eq!(asks(ann, says("p", 1, seen, json!([]))), Way::Left, "{what}: another owner's save waited");
                assert_eq!(asks(ann, turn("p", 1)), Way::Write, "{what}: a first save");
                assert_eq!(asks(ann, says("p", 1, seen + 1, json!([]))), Way::Write, "{what}: who has seen it");
                assert_eq!(asks(moss, says("other tab", 9, seen, json!([]))), Way::Left, "{what}: another tab of the same owner");
                let own = if named { Way::Write } else { Way::Left };
                assert_eq!(asks(moss, says("q", 5, seen, json!([]))), own, "{what}: pressed on that page before it");
                assert_eq!(asks(moss, says("q", 7, seen, json!([]))), own, "{what}: pressed on that page after it");
                if !older {
                    assert_eq!(asks(moss, says("new", 1, seen, json!([["q", 6]]))), own, "{what}: after a reload");
                    assert_eq!(asks(moss, says("copy", 9, seen, json!([["q", 5]]))), Way::Left, "{what}: a tab copied before it");
                }
            }
        }
    }

    #[test]
    fn her_own_deleted_role_hides_no_change_of_somebody_else_before_it() {
        let (ann, moss) = (Uuid::from_u128(1), Uuid::from_u128(2));
        for (theirs, want) in [(false, Way::Write), (true, Way::Left)] {
            let mut book = Book::default();
            book.asks("seers", Some((ann, &turn("p", 1))), Now::Other);
            let seen = book.seq();
            if theirs {
                book.asks("seers", Some((moss, &turn("q", 1))), Now::Other);
            }
            book.seers_changed(Some((ann, &turn("p", 2))));
            assert_eq!(book.asks("seers", Some((ann, &says("p", 3, seen, json!([])))), Now::Other), want);
        }
    }

    #[test]
    fn only_who_sees_a_channel_keeps_who_made_its_changes() {
        let (ann, moss) = (Uuid::from_u128(1), Uuid::from_u128(2));
        for (field, want) in [("seers", Way::Left), ("cooldown", Way::Write), ("name", Way::Write), ("about", Way::Write)] {
            let mut book = Book::default();
            book.asks(field, Some((moss, &turn("q", 1))), Now::Other);
            book.asks(field, Some((ann, &turn("p", 1))), Now::Other);
            let keeps = book.fields[field].rest.is_some() || !book.fields[field].made.is_empty();
            assert_eq!((keeps, book.asks(field, Some((ann, &says("p", 2, 0, json!([])))), Now::Other)), (want == Way::Left, want), "{field}");
        }
    }

    #[test]
    fn the_press_of_a_role_is_kept_as_long_as_the_change_it_made() {
        let (ann, moss) = (Uuid::from_u128(1), Uuid::from_u128(2));
        let now = chrono::Utc::now().timestamp();
        let an_hour_later = |book: &mut Book| {
            for field in book.fields.values_mut() {
                field.secs -= KEPT_SECS + 5;
                field.pages.values_mut().for_each(|(_, at)| *at -= KEPT_SECS + 5);
            }
            book.asks_at("cooldown", "", Some((moss, &turn("q", 1))), Now::Other, now);
            *book = Book { of_channel: true, ..Book::of(book.changed().unwrap()) };
        };
        let mut book = Book { of_channel: true, ..Book::default() };
        book.seers_changed(Some((ann, &turn("p", 3))));
        an_hour_later(&mut book);
        an_hour_later(&mut book);
        assert_eq!(book.asks("seers", Some((ann, &says("tab", 1, 0, json!([])))), Now::Other), Way::Left, "another tab had not seen it");
        assert_eq!(book.asks("seers", Some((ann, &says("older", 1, 0, json!([["p", 2]])))), Now::Other), Way::Left, "the delete came after the presses it names");
        assert_eq!(book.asks("seers", Some((moss, &says("his", 1, 0, json!([["p", 3]])))), Now::Other), Way::Left, "it was not his");
        assert_eq!(book.asks("seers", Some((ann, &says("new", 1, 0, json!([["p", 3]])))), Now::Other), Way::Write, "her own delete");
        for n in 0..=MAKERS_KEPT as i64 {
            book.asks("seers", Some((moss, &says(&format!("m{n}"), 1, book.seq(), json!([])))), Now::Other);
        }
        an_hour_later(&mut book);
        assert!(!book.fields.contains_key(SEERS_BY_ROLE), "it goes with the change it made");
    }

    #[test]
    fn what_other_fields_of_a_channel_did_an_hour_ago_holds_back_nobody_who_sets_who_sees_it() {
        let (ann, moss) = (Uuid::from_u128(1), Uuid::from_u128(2));
        let now = chrono::Utc::now().timestamp();
        let stored = |book: &mut Book| Book { of_channel: true, ..Book::of(book.changed().unwrap()) };
        for theirs in [false, true] {
            let mut book = Book { of_channel: true, ..Book::default() };
            if theirs {
                book.asks_at("seers", "", Some((moss, &turn("q", 1))), Now::Other, now - KEPT_SECS - 9);
            }
            let heard = book.seq();
            book.asks_at("cooldown", "", Some((ann, &turn("p", 1))), Now::Other, now - KEPT_SECS - 5);
            book.asks_at("name", "", Some((ann, &turn("p", 2))), Now::Other, now);
            let mut book = stored(&mut book);
            assert!(!book.fields.contains_key("cooldown"));
            if theirs {
                assert_eq!(book.asks("seers", Some((ann, &says("old", 1, heard - 1, json!([])))), Now::Other), Way::Left, "his change is not forgotten");
            }
            assert_eq!(book.asks("seers", Some((ann, &says("p", 3, heard, json!([])))), Now::Other), Way::Write, "nobody else changed who sees it since");
            let mut book = stored(&mut book);
            assert_eq!(book.asks("seers", Some((moss, &says("q", 2, heard, json!([])))), Now::Other), Way::Left, "her change is one he had not seen");
        }
        for of_channel in [false, true] {
            let mut book = Book { of_channel, ..Book::default() };
            book.asks_at("seers", "", Some((moss, &turn("q", 1))), Now::Other, now - KEPT_SECS - 9);
            book.asks_at("name", "", Some((moss, &turn("q", 2))), Now::Other, now);
            let mut book = Book { of_channel, ..Book::of(book.changed().unwrap()) };
            assert_eq!((book.gone, book.fields.contains_key("seers")), (1, of_channel));
            assert_eq!(book.asks("about", Some((ann, &says("p", 1, 0, json!([])))), Now::Other), Way::Left, "the other fields are judged as before");
        }
        let mut book = Book { of_channel: true, ..Book::of(json!({ "seq": 9, "gone": 9 })) };
        book.asks_at("cooldown", "", None, Now::Other, now - KEPT_SECS - 5);
        let mut book = stored(&mut book);
        assert_eq!(book.asks("seers", Some((ann, &says("p", 1, 8, json!([])))), Now::Other), Way::Left, "what was forgotten before may have been who sees it");
        assert_eq!(book.asks("seers", Some((ann, &says("r", 1, 9, json!([])))), Now::Other), Way::Write);
    }

    #[test]
    fn a_press_names_only_so_many_pages_before_it() {
        let who = Uuid::from_u128(1);
        for (others, want) in [(PAGES_BEFORE - 1, Way::Write), (PAGES_BEFORE, Way::Left)] {
            let mut book = Book::default();
            let old = turn("old", 1);
            book.asks("about", Some((who, &old)), Now::Other);
            let after: Vec<Value> = (0..others).map(|i| json!([format!("page {i}"), 1])).chain([json!(["old", 1])]).collect();
            let late: Turn = serde_json::from_value(json!({ "page": "new", "n": 1, "seen": 0, "after": after })).unwrap();
            assert_eq!(book.asks("about", Some((who, &late)), Now::Other), want);
        }
    }

    #[test]
    fn a_long_page_word_costs_no_more_than_a_short_one() {
        let long = "p".repeat(1 << 20);
        assert_eq!(page_key(Uuid::nil(), &long), page_key(Uuid::nil(), &long[..PAGE_BYTES_READ]));
        assert_ne!(page_key(Uuid::nil(), &long), page_key(Uuid::nil(), &long[..PAGE_BYTES_READ - 1]));
    }

    #[test]
    fn a_book_names_no_account() {
        let who = Uuid::from_u128(7);
        let mut book = Book::default();
        let press = turn("a page", 1);
        book.asks("about", Some((who, &press)), Now::Other);
        let stored = book.changed().unwrap().to_string();
        assert!(!stored.contains(&who.to_string()) && !stored.contains("a page"));
    }
}
