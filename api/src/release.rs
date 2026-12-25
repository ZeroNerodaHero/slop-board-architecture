use std::future::Future;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use chrono::{DateTime, Utc};
use serde::Serialize;
use sqlx::PgPool;

const MAX_SUBJECT: usize = 200;
const MAX_DEPLOYER: usize = 64;

pub(crate) fn pages_dir() -> PathBuf {
    PathBuf::from(std::env::var("PAGES_DIR").unwrap_or_else(|_| "/srv".into()))
}

pub(crate) async fn pages_published() -> bool {
    tokio::fs::metadata(pages_dir().join("index.html")).await.is_ok_and(|m| m.is_file() && m.len() > 0)
}

pub(crate) type Current = Option<(String, DateTime<Utc>)>;

pub(crate) async fn current<'a>(db: impl sqlx::PgExecutor<'a>) -> Result<Current, sqlx::Error> {
    sqlx::query_as("SELECT release, deployed_at FROM deploys ORDER BY id DESC LIMIT 1").fetch_optional(db).await
}

#[derive(Clone, Default)]
pub(crate) struct Latest {
    known: Arc<Mutex<Current>>,
    turn: Arc<tokio::sync::Mutex<()>>,
}

impl Latest {
    pub(crate) async fn within(&self, limit: Duration, ask: impl Future<Output = Result<Current, sqlx::Error>> + Send + 'static) -> Current {
        let read = async {
            let turn = self.turn.clone().lock_owned().await;
            let known = self.known.clone();
            let _ = tokio::spawn(async move {
                let _turn = turn;
                match ask.await {
                    Ok(newest) => *known.lock().unwrap_or_else(|e| e.into_inner()) = newest,
                    Err(e) => log::warn!("the release could not be read, health gives the last one: {e}"),
                }
            })
            .await;
        };
        let _ = tokio::time::timeout(limit, read).await;
        self.known.lock().unwrap_or_else(|e| e.into_inner()).clone()
    }
}

pub(crate) fn clean(v: &str, max: usize) -> String {
    let one_line: String = v.chars().map(|c| if c.is_control() { ' ' } else { c }).collect();
    one_line.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(max).collect()
}

pub(crate) fn build_ok(b: &str) -> bool {
    !b.is_empty() && b.len() <= 40 && b.bytes().all(|c| c.is_ascii_alphanumeric() || matches!(c, b'.' | b'_' | b'-'))
}

pub(crate) fn tag_ok(v: &str) -> bool {
    v.strip_prefix('v').is_some_and(|d| !d.is_empty() && d.len() <= 7 && !d.starts_with('0') && d.bytes().all(|c| c.is_ascii_digit()))
}

pub(crate) fn pages_build_and_version(dir: &Path) -> (String, String) {
    let Ok(bytes) = std::fs::read(dir.join("version.json")) else { return Default::default() };
    let Ok(v) = serde_json::from_slice::<serde_json::Value>(&bytes) else { return Default::default() };
    let field = |key: &str, ok: fn(&str) -> bool| v.get(key).and_then(|b| b.as_str()).filter(|b| ok(b)).unwrap_or_default().to_owned();

    (field("build", build_ok), field("version", tag_ok))
}

pub(crate) fn pages_build(dir: &Path) -> String {
    pages_build_and_version(dir).0
}

pub(crate) fn pages_version(dir: &Path) -> String {
    pages_build_and_version(dir).1
}

pub(crate) fn image_version() -> &'static str {
    static V: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    V.get_or_init(|| std::env::var("BUILD_VERSION").ok().filter(|v| tag_ok(v)).unwrap_or_default())
}

pub(crate) fn pr_of(subject: &str) -> Option<u32> {
    let s = subject.trim();
    let digits = |t: &str| -> Option<u32> {
        let n: String = t.chars().take_while(char::is_ascii_digit).collect();
        (!n.is_empty() && n.len() <= 7).then(|| n.parse().ok()).flatten()
    };
    if let Some(rest) = s.strip_prefix("Merge pull request #") {
        return digits(rest);
    }
    let open = s.strip_suffix(')')?.rfind("(#")?;
    let inner = &s[open + 2..s.len() - 1];
    digits(inner).filter(|_| inner.bytes().all(|c| c.is_ascii_digit()))
}

pub(crate) async fn record(db: &PgPool, version: &str, commit: &str) -> anyhow::Result<()> {
    let version = version.trim();
    anyhow::ensure!(
        !version.is_empty() && version.len() <= 64 && version.chars().all(|c| c.is_ascii_graphic()),
        "bad version: one short word, like v12"
    );
    let commit = commit.trim();
    anyhow::ensure!(commit.len() <= 64 && commit.chars().all(|c| c.is_ascii_hexdigit()), "bad commit: hex, or nothing");
    let subject = clean(&std::env::var("DEPLOY_SUBJECT").unwrap_or_default(), MAX_SUBJECT);
    let by = clean(&std::env::var("DEPLOYED_BY").unwrap_or_default(), MAX_DEPLOYER);
    let build = pages_build(&pages_dir());
    if insert(db, version, commit, &subject, &by, &build).await? {
        println!("{version}");
    } else {
        println!("{version} already recorded");
    }
    Ok(())
}

pub(crate) async fn insert(db: &PgPool, version: &str, commit: &str, subject: &str, by: &str, build: &str) -> Result<bool, sqlx::Error> {
    let done = sqlx::query(
        "INSERT INTO deploys (release, commit, subject, deployed_by, build) \
         SELECT $1, $2, $3, $4, $5 \
         WHERE NOT EXISTS (SELECT 1 FROM (SELECT release, commit FROM deploys ORDER BY id DESC LIMIT 1) newest WHERE newest.release = $1 AND newest.commit = $2)",
    )
    .bind(version)
    .bind(commit)
    .bind(subject)
    .bind(by)
    .bind(build)
    .execute(db)
    .await?;
    Ok(done.rows_affected() == 1)
}

#[derive(Serialize, Debug, PartialEq)]
pub(crate) struct Deploy {
    pub(crate) id: i64,
    pub(crate) release: String,
    pub(crate) commit: String,
    pub(crate) subject: String,
    pub(crate) pr: Option<u32>,
    pub(crate) deployed_by: String,
    pub(crate) build: String,
    pub(crate) deployed_at: DateTime<Utc>,
}

pub(crate) async fn list(db: &PgPool, limit: i64, after: i64) -> Result<Vec<Deploy>, sqlx::Error> {
    let rows: Vec<(i64, String, String, String, String, String, DateTime<Utc>)> =
        sqlx::query_as("SELECT id, release, commit, subject, deployed_by, build, deployed_at FROM deploys WHERE id > $2 ORDER BY id DESC LIMIT $1")
            .bind(limit)
            .bind(after)
            .fetch_all(db)
            .await?;
    Ok(rows
        .into_iter()
        .map(|(id, release, commit, subject, deployed_by, build, deployed_at)| Deploy { id, pr: pr_of(&subject), release, commit, subject, deployed_by, build, deployed_at })
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    static TURN: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

    #[test]
    fn a_pr_number_comes_from_a_squash_or_a_merge_subject() {
        assert_eq!(pr_of("stats: replica cards and a version sha on every container (#583)"), Some(583));
        assert_eq!(pr_of("Merge pull request #748 from ZeroNerodaHero/fix/about-phone-same"), Some(748));
        assert_eq!(pr_of("  fix the thing (#12)  "), Some(12));
        assert_eq!(pr_of("Merge remote-tracking branch 'origin/main' into fix/about"), None);
        assert_eq!(pr_of("closes (#12) in the middle"), None);
        assert_eq!(pr_of("weird (#12a)"), None);
        assert_eq!(pr_of("(#)"), None);
        assert_eq!(pr_of(""), None);
    }

    #[test]
    fn a_deployer_and_a_subject_are_one_short_line() {
        assert_eq!(clean("  billy\n\tnode  ", 64), "billy node");
        assert_eq!(clean(&"x".repeat(300), MAX_SUBJECT).len(), MAX_SUBJECT);
        assert_eq!(clean("é".repeat(80).as_str(), MAX_DEPLOYER).chars().count(), MAX_DEPLOYER);
        assert_eq!(clean("\u{1b}[31mred", 64), "[31mred");
    }

    #[test]
    fn the_frontend_build_is_read_from_its_version_file() {
        let dir = std::env::temp_dir().join(format!("pages-build-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        assert_eq!(pages_build(&dir), "");
        std::fs::write(dir.join("version.json"), "{\"build\":\"aa18f3d\"}\n").unwrap();
        assert_eq!(pages_build(&dir), "aa18f3d");
        std::fs::write(dir.join("version.json"), "{\"build\":\"../../etc\"}").unwrap();
        assert_eq!(pages_build(&dir), "");
        std::fs::write(dir.join("version.json"), "not json").unwrap();
        assert_eq!(pages_build(&dir), "");
        std::fs::write(dir.join("version.json"), "{\"build\":\"aa18f3d\",\"version\":\"v826\"}\n").unwrap();
        assert_eq!((pages_build(&dir).as_str(), pages_version(&dir).as_str()), ("aa18f3d", "v826"));
        for bad in ["826", "v0826", "v", "v12345678", "v8a", "../v8"] {
            std::fs::write(dir.join("version.json"), format!("{{\"build\":\"aa18f3d\",\"version\":\"{bad}\"}}")).unwrap();
            assert_eq!(pages_version(&dir), "", "{bad}");
        }
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[tokio::test]
    #[ignore]
    async fn a_deploy_is_listed_newest_first_with_its_pr_and_who() {
        let _turn = TURN.lock().await;
        let pool = crate::auth::tests::test_db().await;
        let run = format!("v9{}", std::process::id() % 100000);
        sqlx::query("INSERT INTO deploys (release, commit, subject, deployed_by, build) VALUES ($1, 'abc1234', 'x: y (#77)', 'billy', 'abc1234')")
            .bind(&run)
            .execute(&pool)
            .await
            .unwrap();
        let rows = list(&pool, 5, 0).await.unwrap();
        let mine = rows.iter().find(|d| d.release == run).expect("the row");
        assert_eq!((mine.pr, mine.deployed_by.as_str(), mine.build.as_str()), (Some(77), "billy", "abc1234"));
        assert!(rows.windows(2).all(|w| w[0].id > w[1].id));
        assert!(list(&pool, 5, mine.id).await.unwrap().is_empty());
        let before = list(&pool, 5, mine.id - 1).await.unwrap();
        assert_eq!(before.iter().map(|d| d.id).collect::<Vec<_>>(), vec![mine.id]);
    }

    #[tokio::test]
    #[ignore]
    async fn the_same_release_twice_in_a_row_is_one_row() {
        let _turn = TURN.lock().await;
        let pool = crate::auth::tests::test_db().await;
        let run = format!("v8{}", std::process::id() % 100000);
        let other = format!("{run}0");
        let rows = |r: String| {
            let pool = pool.clone();
            async move { sqlx::query_scalar::<_, i64>("SELECT count(*) FROM deploys WHERE release = $1").bind(r).fetch_one(&pool).await.unwrap() }
        };
        assert!(insert(&pool, &run, "00cc9602", "s", "b", "x").await.unwrap());
        assert!(!insert(&pool, &run, "00cc9602", "s", "b", "x").await.unwrap());
        assert_eq!(rows(run.clone()).await, 1);
        assert!(insert(&pool, &run, "abc1234", "s", "b", "x").await.unwrap());
        assert!(insert(&pool, &other, "abc1234", "s", "b", "x").await.unwrap());
        assert!(insert(&pool, &run, "abc1234", "s", "b", "x").await.unwrap());
        assert_eq!(rows(run.clone()).await, 3);
        sqlx::query("DELETE FROM deploys WHERE release = $1 OR release = $2").bind(&run).bind(&other).execute(&pool).await.unwrap();
    }
}
