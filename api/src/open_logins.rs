use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use sqlx::PgPool;
use tokio::sync::{watch, Notify};
use tokio::time::{Instant, MissedTickBehavior};
use uuid::Uuid;

use crate::auth::LoginHash;
use crate::chat_access::RETRY_EVERY;
use crate::socket::locked;

const CHECK_TIMEOUT: Duration = Duration::from_secs(5);
const LOGINS_PER_QUERY: usize = 500;

#[derive(Clone, Default)]
pub(crate) struct OpenLogins(Arc<Inner>);

#[derive(Default)]
struct Inner {
    held: Mutex<HashMap<u64, Entry>>,
    ended: Mutex<HashSet<Uuid>>,
    nudge: Notify,
    next: AtomicU64,
}

struct Entry {
    hash: LoginHash,
    account: Option<Uuid>,
    news: Arc<News>,
}

#[derive(Default)]
struct News {
    over: AtomicBool,
    bell: Notify,
}

pub(crate) struct Login {
    all: OpenLogins,
    id: u64,
    news: Arc<News>,
}

fn is_of(entry: &Entry, account: Uuid) -> bool {
    entry.account.is_none_or(|a| a == account)
}

impl OpenLogins {
    pub(crate) fn hold(&self, hash: Option<LoginHash>, account: Option<Uuid>) -> Login {
        let login = Login { all: self.clone(), id: self.0.next.fetch_add(1, Ordering::Relaxed), news: Arc::default() };
        if let Some(hash) = hash {
            locked(&self.0.held).insert(login.id, Entry { hash, account, news: login.news.clone() });
        }
        login
    }

    pub(crate) fn ended(&self, account: Uuid) {
        if locked(&self.0.held).values().any(|e| is_of(e, account)) {
            locked(&self.0.ended).insert(account);
            self.0.nudge.notify_one();
        }
    }

    fn hashes(&self, wanted: impl Fn(&Entry) -> bool) -> Vec<LoginHash> {
        let hashes: HashSet<LoginHash> = locked(&self.0.held).values().filter(|e| wanted(e)).map(|e| e.hash).collect();
        hashes.into_iter().collect()
    }

    fn end(&self, gone: &HashSet<LoginHash>) {
        for entry in locked(&self.0.held).values().filter(|e| gone.contains(&e.hash)) {
            entry.news.over.store(true, Ordering::Release);
            entry.news.bell.notify_one();
        }
    }

    async fn check(&self, db: &PgPool, asked: &[LoginHash]) -> bool {
        for some in asked.chunks(LOGINS_PER_QUERY) {
            match tokio::time::timeout(CHECK_TIMEOUT, crate::auth::ended_logins(db, some)).await {
                Ok(Ok(gone)) if gone.is_empty() => {}
                Ok(Ok(gone)) => self.end(&gone),
                Ok(Err(e)) => {
                    log::warn!("cannot check the logins of open connections, trying again: {e}");
                    return false;
                }
                Err(_) => {
                    log::warn!("checking the logins of open connections timed out, trying again");
                    return false;
                }
            }
        }
        true
    }

    pub(crate) async fn keep(self, db: PgPool, every: Duration, mut shutdown: watch::Receiver<bool>) {
        let mut full = tokio::time::interval_at(Instant::now() + every, every);
        full.set_missed_tick_behavior(MissedTickBehavior::Delay);
        let mut everyone = false;
        let mut waiting: HashSet<Uuid> = HashSet::new();
        loop {
            tokio::select! {
                _ = shutdown.changed() => return,
                _ = self.0.nudge.notified() => {}
                _ = full.tick() => everyone = true,
                _ = tokio::time::sleep(RETRY_EVERY), if everyone || !waiting.is_empty() => {}
            }
            waiting.extend(locked(&self.0.ended).drain());
            let asked = self.hashes(|e| everyone || waiting.iter().any(|account| is_of(e, *account)));
            if self.check(&db, &asked).await {
                everyone = false;
                waiting.clear();
            }
        }
    }
}

impl Login {
    pub(crate) fn belongs_to(&mut self, account: Option<Uuid>) {
        match account {
            Some(account) => {
                if let Some(entry) = locked(&self.all.0.held).get_mut(&self.id) {
                    entry.account = Some(account);
                }
            }
            None => *self = self.all.hold(None, None),
        }
    }

    pub(crate) fn over(&self) -> bool {
        self.news.over.load(Ordering::Acquire)
    }

    pub(crate) async fn rung(&self) {
        self.news.bell.notified().await;
    }
}

impl Drop for Login {
    fn drop(&mut self) {
        locked(&self.all.0.held).remove(&self.id);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::auth::tests::{row, test_db};
    use crate::auth::{open_login, Account};

    fn hash(n: u8) -> Option<LoginHash> {
        Some([n; 32])
    }

    async fn over(login: &Login, within: Duration) -> bool {
        login.over() || (tokio::time::timeout(within, login.rung()).await.is_ok() && login.over())
    }

    async fn login_of(db: &PgPool, account: &Account) -> LoginHash {
        use sha2::Digest;
        sha2::Sha256::digest(open_login(db, account).await.unwrap().as_bytes()).into()
    }

    #[test]
    fn a_connection_is_asked_about_while_it_is_open_and_only_for_its_account() {
        let all = OpenLogins::default();
        let (ann, bob) = (Uuid::from_u128(1), Uuid::from_u128(2));
        let mut mine = all.hold(hash(1), None);
        all.ended(bob);
        assert_eq!(all.0.ended.lock().unwrap().drain().count(), 1, "until its account is known any news may be about it");
        mine.belongs_to(Some(ann));
        all.ended(bob);
        assert!(all.0.ended.lock().unwrap().is_empty());
        let again = all.hold(hash(1), Some(ann));
        assert_eq!(all.hashes(|e| is_of(e, ann)), vec![[1; 32]], "two connections of one login are one question");
        drop(again);
        mine.belongs_to(None);
        assert!(all.0.held.lock().unwrap().is_empty(), "nobody has no login to lose");
        assert!(!mine.over());
    }

    #[test]
    fn a_connection_that_moved_to_another_login_does_not_end_with_the_first() {
        let all = OpenLogins::default();
        let mut login = all.hold(hash(1), None);
        let other = all.hold(hash(3), None);
        login = {
            let next = all.hold(hash(2), None);
            drop(login);
            next
        };
        all.end(&HashSet::from([[1; 32], [3; 32]]));
        assert!(!login.over());
        assert!(other.over());
        assert_eq!(all.0.held.lock().unwrap().len(), 2);
    }

    #[tokio::test]
    async fn a_database_error_ends_nobody_and_is_not_an_answer() {
        let db = sqlx::postgres::PgPoolOptions::new().acquire_timeout(Duration::from_millis(200)).connect_lazy("postgres://nobody@127.0.0.1:1/none").unwrap();
        let all = OpenLogins::default();
        let login = all.hold(hash(1), None);
        assert!(!all.check(&db, &all.hashes(|_| true)).await);
        assert!(!login.over());
    }

    #[tokio::test]
    #[ignore]
    async fn the_slow_check_finds_a_login_that_ended_or_ran_out_with_no_news() {
        let db = test_db().await;
        let name = format!("slowlogin{}", std::process::id());
        let account = Account { id: row(&db, &name, Some("h")).await, name };
        let (kept, deleted, expired) = (login_of(&db, &account).await, login_of(&db, &account).await, login_of(&db, &account).await);
        let all = OpenLogins::default();
        let [kept_open, deleted_open, expired_open] = [kept, deleted, expired].map(|h| all.hold(Some(h), Some(account.id)));
        let (_stop, shutdown) = watch::channel(false);
        let keeper = tokio::spawn(all.clone().keep(db.clone(), Duration::from_millis(200), shutdown));
        assert!(!over(&deleted_open, Duration::from_millis(600)).await);
        sqlx::query("DELETE FROM logins WHERE token_hash = $1").bind(deleted.as_slice()).execute(&db).await.unwrap();
        sqlx::query("UPDATE logins SET expires_at = now() WHERE token_hash = $1").bind(expired.as_slice()).execute(&db).await.unwrap();
        assert!(over(&deleted_open, Duration::from_secs(5)).await);
        assert!(over(&expired_open, Duration::from_secs(5)).await);
        assert!(!kept_open.over());
        sqlx::query("DELETE FROM users WHERE id = $1").bind(account.id).execute(&db).await.unwrap();
        assert!(over(&kept_open, Duration::from_secs(5)).await, "an account that is gone has no login");
        keeper.abort();
    }

    #[tokio::test]
    #[ignore]
    async fn many_open_logins_are_asked_about_in_a_few_questions() {
        let db = test_db().await;
        let name = format!("manylogin{}", std::process::id());
        let account = Account { id: row(&db, &name, Some("h")).await, name };
        let real = login_of(&db, &account).await;
        let all = OpenLogins::default();
        let kept = all.hold(Some(real), Some(account.id));
        let gone: Vec<Login> = (0..5000u32)
            .map(|n| {
                let mut hash = [7; 32];
                hash[..4].copy_from_slice(&n.to_be_bytes());
                all.hold(Some(hash), None)
            })
            .collect();
        let started = Instant::now();
        assert!(all.check(&db, &all.hashes(|_| true)).await);
        println!("5001 open logins checked in {:?}", started.elapsed());
        assert!(gone.iter().all(Login::over));
        assert!(!kept.over());
        sqlx::query("DELETE FROM users WHERE id = $1").bind(account.id).execute(&db).await.unwrap();
    }
}
