use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use chacha20poly1305::aead::{Aead, KeyInit, Payload};
use chacha20poly1305::{XChaCha20Poly1305, XNonce};
use rand::RngCore;
use redis::aio::ConnectionLike;
use redis::streams::StreamRangeReply;
use uuid::Uuid;

use crate::presence::{now_ms, EVENTS_KEY};

const KEY: &str = "visit_mark_key";
const KEY_LEN: usize = 32;
const NONCE_LEN: usize = 24;
const PLAIN_LEN: usize = 24;
const GOOD_FOR_MS: i64 = 30_000;
pub(crate) const LONGEST: usize = 128;

pub(crate) struct Newest {
    key: [u8; KEY_LEN],
    entry: (u64, u64),
    at: i64,
}

fn parts(entry: &str) -> Option<(u64, u64)> {
    let (ms, seq) = entry.split_once('-')?;
    Some((ms.parse().ok()?, seq.parse().ok()?))
}

fn bound(group: &str, account: Option<Uuid>) -> Vec<u8> {
    let mut to = account.map(|id| id.as_bytes().to_vec()).unwrap_or_default();
    to.push(b'/');
    to.extend_from_slice(group.as_bytes());
    to
}

impl Newest {
    pub(crate) fn sealed(&self, group: &str, account: Option<Uuid>) -> String {
        let mut plain = Vec::with_capacity(PLAIN_LEN);
        plain.extend_from_slice(&self.entry.0.to_be_bytes());
        plain.extend_from_slice(&self.entry.1.to_be_bytes());
        plain.extend_from_slice(&self.at.to_be_bytes());
        let mut out = vec![0u8; NONCE_LEN];
        rand::rngs::OsRng.fill_bytes(&mut out);
        let sealed = XChaCha20Poly1305::new((&self.key).into()).encrypt(XNonce::from_slice(&out), Payload { msg: &plain, aad: &bound(group, account) }).expect("sealing a short mark");
        out.extend_from_slice(&sealed);
        URL_SAFE_NO_PAD.encode(out)
    }
}

fn opened(key: &[u8; KEY_LEN], mark: &str, group: &str, account: Option<Uuid>, now: i64) -> Option<String> {
    let raw = URL_SAFE_NO_PAD.decode(mark).ok()?;
    let (nonce, sealed) = raw.split_at_checked(NONCE_LEN)?;
    let plain = XChaCha20Poly1305::new(key.into()).decrypt(XNonce::from_slice(nonce), Payload { msg: sealed, aad: &bound(group, account) }).ok()?;
    let plain: [u8; PLAIN_LEN] = plain.try_into().ok()?;
    let part = |n: usize| -> [u8; 8] { std::array::from_fn(|i| plain[n * 8 + i]) };
    if now.abs_diff(i64::from_be_bytes(part(2))) > GOOD_FOR_MS as u64 {
        return None;
    }
    Some(format!("{}-{}", u64::from_be_bytes(part(0)), u64::from_be_bytes(part(1))))
}

async fn made_key<C: ConnectionLike>(r: &mut C) -> Result<Option<[u8; KEY_LEN]>, redis::RedisError> {
    let mut fresh = [0u8; KEY_LEN];
    rand::rngs::OsRng.fill_bytes(&mut fresh);
    let (kept,): (Option<Vec<u8>>,) = redis::pipe().cmd("SET").arg(KEY).arg(&fresh[..]).arg("NX").ignore().cmd("GET").arg(KEY).query_async(r).await?;
    Ok(kept.and_then(|key| key.try_into().ok()))
}

async fn read<C: ConnectionLike>(r: &mut C) -> Result<Option<Newest>, redis::RedisError> {
    let (key, last): (Option<Vec<u8>>, StreamRangeReply) = redis::pipe().cmd("GET").arg(KEY).cmd("XREVRANGE").arg(EVENTS_KEY).arg("+").arg("-").arg("COUNT").arg(1).query_async(r).await?;
    let Some(entry) = last.ids.first().and_then(|entry| parts(&entry.id)) else { return Ok(None) };
    let key = match key {
        Some(key) => key.try_into().ok(),
        None => made_key(r).await?,
    };
    Ok(key.map(|key| Newest { key, entry, at: now_ms() }))
}

pub(crate) async fn newest<C: ConnectionLike>(r: &mut C) -> Option<Newest> {
    read(r).await.unwrap_or_else(|e| {
        log::warn!("visit mark: {e}");
        None
    })
}

pub(crate) async fn open<C: ConnectionLike>(r: &mut C, mark: &str, group: &str, account: Option<Uuid>) -> Result<Option<String>, redis::RedisError> {
    let key: Option<Vec<u8>> = redis::cmd("GET").arg(KEY).query_async(r).await?;
    Ok(key.and_then(|key| key.try_into().ok()).and_then(|key| opened(&key, mark, group, account, now_ms())))
}

#[cfg(test)]
mod tests {
    use super::*;

    const NOW: i64 = 1_798_000_000_000;

    #[test]
    fn a_mark_opens_only_for_its_group_and_reader_while_it_is_fresh() {
        let (me, other) = (Some(Uuid::from_u128(1)), Some(Uuid::from_u128(2)));
        let key = [7; KEY_LEN];
        let read = Newest { key, entry: (NOW as u64, 3), at: NOW };
        let mark = read.sealed("club", me);
        let opens = |mark: &str, group: &str, account, now| opened(&key, mark, group, account, now);
        let whole = Some(format!("{NOW}-3"));
        assert_eq!(opens(&mark, "club", me, NOW), whole);
        assert_eq!(opens(&mark, "club", me, NOW + GOOD_FOR_MS), whole);
        assert_eq!(opens(&read.sealed("club", None), "club", None, NOW - 1_000), whole, "two machines with clocks a little apart");
        let mut bent = mark.clone().into_bytes();
        bent[60] = if bent[60] == b'A' { b'B' } else { b'A' };
        let bent = String::from_utf8(bent).unwrap();
        for (why, got) in [
            ("another group", opens(&mark, "club2", me, NOW)),
            ("another account", opens(&mark, "club", other, NOW)),
            ("signed out", opens(&mark, "club", None, NOW)),
            ("an old one", opens(&mark, "club", me, NOW + GOOD_FOR_MS + 1)),
            ("another key", opened(&[8; KEY_LEN], &mark, "club", me, NOW)),
            ("a changed letter", opens(&bent, "club", me, NOW)),
            ("cut short", opens(&mark[..40], "club", me, NOW)),
            ("only a few letters", opens("abc", "club", me, NOW)),
            ("nothing", opens("", "club", me, NOW)),
            ("the older kind", opens(&format!("{NOW}-3"), "club", me, NOW)),
        ] {
            assert_eq!(got, None, "{why}");
        }
    }

    #[test]
    fn every_mark_is_new_and_as_long_as_the_others() {
        let mark = |entry, at| Newest { key: [7; KEY_LEN], entry, at }.sealed("club", None);
        let marks = [mark((NOW as u64, 0), NOW), mark((NOW as u64, 0), NOW), mark((NOW as u64 + 5, 12), NOW + 9), mark((0, 1), 0)];
        assert!(marks.iter().all(|one| one.len() == marks[0].len() && one.len() <= LONGEST), "{marks:?}");
        assert_eq!(marks.iter().collect::<std::collections::HashSet<_>>().len(), marks.len());
    }
}
