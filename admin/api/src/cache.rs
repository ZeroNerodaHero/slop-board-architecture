use std::collections::HashMap;
use std::hash::Hash;
use std::time::{Duration, Instant};

pub(crate) struct Ttl<K, V> {
    ttl: Duration,
    cap: usize,
    map: HashMap<K, (Instant, V)>,
}

impl<K: Eq + Hash + Clone, V: Clone> Ttl<K, V> {
    pub(crate) fn new(ttl: Duration, cap: usize) -> Self {
        Self { ttl, cap: cap.max(1), map: HashMap::new() }
    }

    pub(crate) fn get(&self, key: &K, now: Instant) -> Option<V> {
        self.map.get(key).filter(|(at, _)| now.saturating_duration_since(*at) < self.ttl).map(|(_, v)| v.clone())
    }

    pub(crate) fn put(&mut self, key: K, value: V, now: Instant) {
        let ttl = self.ttl;
        self.map.retain(|_, (at, _)| now.saturating_duration_since(*at) < ttl);
        if self.map.len() >= self.cap && !self.map.contains_key(&key) {
            if let Some(oldest) = self.map.iter().min_by_key(|(_, (at, _))| *at).map(|(k, _)| k.clone()) {
                self.map.remove(&oldest);
            }
        }
        self.map.insert(key, (now, value));
    }

    #[cfg(test)]
    pub(crate) fn len(&self) -> usize {
        self.map.len()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_value_lasts_until_its_ttl() {
        let t0 = Instant::now();
        let mut c = Ttl::new(Duration::from_secs(30), 4);
        c.put("a", 1, t0);
        assert_eq!(c.get(&"a", t0 + Duration::from_secs(29)), Some(1));
        assert_eq!(c.get(&"a", t0 + Duration::from_secs(30)), None);
        assert_eq!(c.get(&"b", t0), None);
    }

    #[test]
    fn keys_do_not_share_values() {
        let t0 = Instant::now();
        let mut c = Ttl::new(Duration::from_secs(30), 4);
        c.put(("7d", 0), 1, t0);
        c.put(("7d", -360), 2, t0);
        assert_eq!(c.get(&("7d", 0), t0), Some(1));
        assert_eq!(c.get(&("7d", -360), t0), Some(2));
        assert_eq!(c.get(&("24h", 0), t0), None);
    }

    #[test]
    fn size_stays_bounded() {
        let t0 = Instant::now();
        let mut c = Ttl::new(Duration::from_secs(30), 3);
        for i in 0..10u64 {
            c.put(i, i, t0 + Duration::from_millis(i));
        }
        assert_eq!(c.len(), 3);
        assert_eq!(c.get(&9, t0), Some(9));
        assert_eq!(c.get(&0, t0), None);
    }

    #[test]
    fn expired_entries_are_dropped_on_write() {
        let t0 = Instant::now();
        let mut c = Ttl::new(Duration::from_secs(1), 8);
        c.put(1, 1, t0);
        c.put(2, 2, t0 + Duration::from_secs(5));
        assert_eq!(c.len(), 1);
    }
}
