use std::sync::Mutex;

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(default)]
pub(crate) struct Count {
    pub(crate) working: Option<bool>,
    pub(crate) failed_in_a_row: u32,
    pub(crate) last_failed_at: Option<DateTime<Utc>>,
}

#[derive(Default)]
pub(crate) struct Check(Mutex<Count>);

impl Check {
    pub(crate) fn heard(&self, works: Option<bool>) {
        let Some(works) = works else { return };
        let mut count = self.0.lock().unwrap_or_else(|e| e.into_inner());
        count.working = Some(works);
        if works {
            count.failed_in_a_row = 0;
        } else {
            count.failed_in_a_row = count.failed_in_a_row.saturating_add(1);
            count.last_failed_at = Some(Utc::now());
        }
    }

    fn read(&self) -> Count {
        self.0.lock().unwrap_or_else(|e| e.into_inner()).clone()
    }
}

pub(crate) struct Checks {
    since: DateTime<Utc>,
    pub(crate) picture: Check,
    pub(crate) human: Check,
}

impl Default for Checks {
    fn default() -> Self {
        Checks { since: Utc::now(), picture: Check::default(), human: Check::default() }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub(crate) struct Told {
    pub(crate) since: DateTime<Utc>,
    pub(crate) picture: Count,
    pub(crate) human: Count,
}

impl Checks {
    pub(crate) fn told(&self) -> Told {
        Told { since: self.since, picture: self.picture.read(), human: self.human.read() }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_row_of_failures_grows_until_an_answer_and_an_unclear_one_changes_nothing() {
        let checks = Checks::default();
        assert_eq!(checks.told().picture, Count::default());
        checks.picture.heard(None);
        assert_eq!(checks.told().picture.working, None);
        checks.picture.heard(Some(false));
        checks.picture.heard(None);
        checks.picture.heard(Some(false));
        let down = checks.told();
        assert_eq!((down.picture.working, down.picture.failed_in_a_row), (Some(false), 2));
        assert_eq!(down.human, Count::default(), "each check has a count of its own");
        checks.picture.heard(Some(true));
        let up = checks.told();
        assert_eq!((up.picture.working, up.picture.failed_in_a_row, up.picture.last_failed_at), (Some(true), 0, down.picture.last_failed_at));
        assert_eq!(up.since, down.since);
    }

    #[test]
    fn the_answer_leaves_room_in_the_4096_bytes_a_node_reads_of_health() {
        let checks = Checks::default();
        checks.picture.0.lock().unwrap().failed_in_a_row = u32::MAX - 1;
        checks.picture.heard(Some(false));
        checks.human.heard(Some(false));
        let told = serde_json::to_string(&checks.told()).unwrap();
        assert!(told.len() < 400, "{} bytes: {told}", told.len());
        assert_eq!(serde_json::from_str::<Told>(&told).unwrap(), checks.told());
    }
}
