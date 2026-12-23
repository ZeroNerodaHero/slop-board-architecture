use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use sqlx::PgPool;
use tokio::sync::{watch, Notify};
use tokio::time::{Instant, MissedTickBehavior};
use uuid::Uuid;

use crate::socket::locked;

pub(crate) const CHECK_EVERY: Duration = Duration::from_secs(60);
pub(crate) const RETRY_EVERY: Duration = Duration::from_secs(2);
const CHECK_TIMEOUT: Duration = Duration::from_secs(5);
const PEOPLE_PER_QUERY: usize = 500;

pub(crate) type Seen = Arc<HashSet<String>>;
pub(crate) type Person = (Option<Uuid>, bool);

#[derive(Clone, Default)]
pub(crate) struct Access(Arc<Inner>);

#[derive(Default)]
struct Inner {
    groups: Mutex<HashMap<String, HashMap<u64, Entry>>>,
    changed: Mutex<HashSet<String>>,
    nudge: Notify,
    next: AtomicU64,
}

struct Entry {
    person: Person,
    news: Arc<News>,
}

#[derive(Default)]
struct News {
    seen: Mutex<HashMap<String, Seen>>,
    bell: Notify,
}

pub(crate) struct Pass {
    access: Access,
    id: u64,
    person: Person,
    groups: HashSet<String>,
    news: Arc<News>,
}

pub(crate) fn may_end_access(what: &str) -> bool {
    matches!(what, "access" | "left" | "banned" | "deleted" | "role" | "unrole" | "unheld" | "owner" | "shield" | "unchannel" | "channel_renamed")
}

impl Access {
    pub(crate) fn pass(&self, person: Person) -> Pass {
        Pass { access: self.clone(), id: self.0.next.fetch_add(1, Ordering::Relaxed), person, groups: HashSet::new(), news: Arc::default() }
    }

    pub(crate) fn changed(&self, group: &str) {
        if locked(&self.0.groups).contains_key(group) {
            self.look_again(group);
            self.0.nudge.notify_one();
        }
    }

    fn look_again(&self, group: &str) {
        locked(&self.0.changed).insert(group.to_owned());
    }

    fn next_changed(&self) -> Option<String> {
        let mut changed = locked(&self.0.changed);
        let group = changed.iter().next().cloned()?;
        changed.take(&group)
    }

    fn people(&self, group: &str) -> Vec<Person> {
        let people: HashSet<Person> = locked(&self.0.groups).get(group).into_iter().flatten().map(|(_, e)| e.person).collect();
        people.into_iter().collect()
    }

    fn tell(&self, group: &str, seen: &HashMap<Person, Seen>) {
        for entry in locked(&self.0.groups).get(group).into_iter().flat_map(HashMap::values) {
            if let Some(seen) = seen.get(&entry.person) {
                locked(&entry.news.seen).insert(group.to_owned(), seen.clone());
                entry.news.bell.notify_one();
            }
        }
    }

    pub(crate) async fn check(&self, db: &PgPool, group: &str) -> bool {
        let mut answered = true;
        for people in self.people(group).chunks(PEOPLE_PER_QUERY) {
            match tokio::time::timeout(CHECK_TIMEOUT, crate::groups::text_channels_seen_by(db, group, people)).await {
                Ok(Ok(seen)) => self.tell(group, &seen),
                Ok(Err(e)) => {
                    log::warn!("{group}: cannot check who sees its channels, trying again: {e}");
                    answered = false;
                }
                Err(_) => {
                    log::warn!("{group}: checking who sees its channels timed out, trying again");
                    answered = false;
                }
            }
        }
        answered
    }

    pub(crate) async fn keep(self, db: PgPool, every: Duration, shutdown: watch::Receiver<bool>) {
        let mut full = tokio::time::interval_at(Instant::now() + every, every);
        full.set_missed_tick_behavior(MissedTickBehavior::Delay);
        let mut retry = tokio::time::interval(RETRY_EVERY);
        retry.set_missed_tick_behavior(MissedTickBehavior::Delay);
        let mut rest: Vec<String> = Vec::new();
        let mut failed: HashSet<String> = HashSet::new();
        while !*shutdown.borrow() {
            let Some(group) = self.next_changed().or_else(|| rest.pop()) else {
                tokio::select! {
                    _ = self.0.nudge.notified() => {}
                    _ = retry.tick() => locked(&self.0.changed).extend(failed.drain()),
                    _ = full.tick() => rest = locked(&self.0.groups).keys().cloned().collect(),
                }
                continue;
            };
            if !self.check(&db, &group).await {
                failed.insert(group);
            }
        }
    }
}

impl Pass {
    pub(crate) fn follow(&mut self, group: &str) {
        if self.groups.insert(group.to_owned()) {
            self.enter(group);
        }
    }

    fn enter(&self, group: &str) {
        locked(&self.access.0.groups).entry(group.to_owned()).or_default().insert(self.id, Entry { person: self.person, news: self.news.clone() });
    }

    fn leave(&self, group: &str) {
        let mut groups = locked(&self.access.0.groups);
        if let Some(held) = groups.get_mut(group) {
            held.remove(&self.id);
            if held.is_empty() {
                groups.remove(group);
            }
        }
    }

    pub(crate) fn keep_only(&mut self, needed: &HashSet<String>) {
        let gone: Vec<String> = self.groups.difference(needed).cloned().collect();
        for group in gone {
            self.groups.remove(&group);
            self.leave(&group);
        }
    }

    pub(crate) fn is(&mut self, person: Person) {
        if self.person != person {
            self.person = person;
            for group in &self.groups {
                self.enter(group);
            }
        }
    }

    pub(crate) fn news(&self) -> Vec<(String, Seen)> {
        locked(&self.news.seen).drain().collect()
    }

    pub(crate) async fn rung(&self) {
        self.news.bell.notified().await;
    }

    pub(crate) fn ask_again(&self, group: &str) {
        self.access.look_again(group);
    }
}

impl Drop for Pass {
    fn drop(&mut self) {
        for group in &self.groups {
            self.leave(group);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn seen(channels: &[&str]) -> Seen {
        Arc::new(channels.iter().map(|c| (*c).to_owned()).collect())
    }

    #[test]
    fn facts_that_can_end_access_ask_for_a_check() {
        for what in ["access", "left", "banned", "deleted", "role", "unrole", "unheld", "owner", "shield", "unchannel", "channel_renamed"] {
            assert!(may_end_access(what), "{what}");
        }
        for what in ["joined", "held", "voice", "pin", "about", "timeout"] {
            assert!(!may_end_access(what), "{what}");
        }
    }

    #[test]
    fn a_person_is_asked_about_once_however_many_sockets_they_have() {
        let access = Access::default();
        let ann = (Some(Uuid::from_u128(1)), false);
        let mut passes: Vec<Pass> = (0..5).map(|_| access.pass(ann)).collect();
        passes.push(access.pass((None, false)));
        for pass in &mut passes {
            pass.follow("cats");
        }
        assert_eq!(access.people("cats").len(), 2);
        access.tell("cats", &HashMap::from([(ann, seen(&["general"]))]));
        assert!(passes[..5].iter().all(|p| p.news().len() == 1));
        assert!(passes[5].news().is_empty());
        drop(passes);
        assert!(locked(&access.0.groups).is_empty());
    }

    #[test]
    fn a_change_in_a_group_nobody_here_reads_asks_nothing() {
        let access = Access::default();
        access.changed("cats");
        assert_eq!(access.next_changed(), None);
        let mut pass = access.pass((None, false));
        pass.follow("cats");
        access.changed("cats");
        access.changed("cats");
        assert_eq!(access.next_changed().as_deref(), Some("cats"));
        assert_eq!(access.next_changed(), None);
        pass.keep_only(&HashSet::new());
        access.changed("cats");
        assert_eq!(access.next_changed(), None);
    }

    #[tokio::test]
    async fn a_change_wakes_the_keeper_at_once_only_for_a_group_read_here() {
        let access = Access::default();
        let mut pass = access.pass((None, false));
        pass.follow("cats");
        access.changed("dogs");
        assert!(tokio::time::timeout(Duration::ZERO, access.0.nudge.notified()).await.is_err());
        access.changed("cats");
        assert!(tokio::time::timeout(Duration::ZERO, access.0.nudge.notified()).await.is_ok());
    }

    #[test]
    fn a_pass_follows_who_the_socket_is() {
        let access = Access::default();
        let mut pass = access.pass((None, false));
        pass.follow("cats");
        let ann = (Some(Uuid::from_u128(1)), true);
        pass.is(ann);
        assert_eq!(access.people("cats"), vec![ann]);
    }

    #[tokio::test]
    async fn a_database_error_tells_nobody_and_is_not_an_answer() {
        let db = sqlx::postgres::PgPoolOptions::new().acquire_timeout(Duration::from_millis(200)).connect_lazy("postgres://nobody@127.0.0.1:1/none").unwrap();
        let access = Access::default();
        let mut pass = access.pass((None, false));
        pass.follow("cats");
        assert!(!access.check(&db, "cats").await);
        assert!(pass.news().is_empty());
    }

    #[tokio::test]
    #[ignore]
    async fn a_missed_fact_is_found_by_the_slow_check() {
        let db = crate::auth::tests::test_db().await;
        let group = format!("slowcheck{}", std::process::id());
        sqlx::query("INSERT INTO groups (name, badge, color) VALUES ($1, 'S', '#ffffff')").bind(&group).execute(&db).await.unwrap();
        for channel in ["general", "lounge"] {
            sqlx::query("INSERT INTO channels (server, name, kind) VALUES ($1, $2, 'text')").bind(&group).bind(channel).execute(&db).await.unwrap();
        }
        let access = Access::default();
        let mut pass = access.pass((None, false));
        pass.follow(&group);
        let (_stop, shutdown) = watch::channel(false);
        let keeper = tokio::spawn(access.keep(db.clone(), Duration::from_millis(200), shutdown));
        tokio::time::timeout(Duration::from_secs(5), pass.rung()).await.expect("a first check");
        assert_eq!(pass.news(), vec![(group.clone(), seen(&["general", "lounge"]))]);
        sqlx::query("DELETE FROM channels WHERE server = $1 AND name = 'lounge'").bind(&group).execute(&db).await.unwrap();
        let until = Instant::now() + Duration::from_secs(5);
        loop {
            tokio::time::timeout_at(until, pass.rung()).await.expect("a check that sees the change");
            if pass.news().iter().any(|(_, s)| *s == seen(&["general"])) {
                break;
            }
        }
        keeper.abort();
        sqlx::query("DELETE FROM groups WHERE name = $1").bind(&group).execute(&db).await.unwrap();
    }
}
