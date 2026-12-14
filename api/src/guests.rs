use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use hmac::{Hmac, Mac};
use sha2::Sha256;
use sqlx::PgPool;
use tokio::sync::OnceCell;

type Key = [u8; 32];
type HmacSha256 = Hmac<Sha256>;

const ID_BYTES: usize = 16;
const SIG_BYTES: usize = 16;
const IP_HASH_CHARS: usize = 32;

static KEY: OnceCell<Key> = OnceCell::const_new();

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Guest {
    pub(crate) id: String,
    pub(crate) ip_hash: Option<String>,
    pub(crate) token: String,
}

pub(crate) async fn key(db: &PgPool) -> Result<&'static Key, sqlx::Error> {
    KEY.get_or_try_init(|| async {
        let fresh: Key = rand::random();
        sqlx::query("INSERT INTO chat_guest_key (key) VALUES ($1) ON CONFLICT DO NOTHING").bind(&fresh[..]).execute(db).await?;
        let kept: Vec<u8> = sqlx::query_scalar("SELECT key FROM chat_guest_key").fetch_one(db).await?;
        Key::try_from(kept.as_slice()).map_err(|_| sqlx::Error::Protocol("chat_guest_key is not 32 bytes".into()))
    })
    .await
}

fn mac(key: &Key, what: &str) -> HmacSha256 {
    let mut mac = HmacSha256::new_from_slice(key).expect("hmac key");
    mac.update(what.as_bytes());
    mac
}

pub(crate) fn valid_id(id: &str) -> bool {
    id.len() == 22 && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

fn token_of(key: &Key, id: &str) -> String {
    let sig = mac(key, &format!("guest:{id}")).finalize().into_bytes();
    format!("{id}.{}", URL_SAFE_NO_PAD.encode(&sig[..SIG_BYTES]))
}

pub(crate) fn mint_with(key: &Key) -> String {
    token_of(key, &URL_SAFE_NO_PAD.encode(rand::random::<[u8; ID_BYTES]>()))
}

pub(crate) fn verify_with(key: &Key, token: &str) -> Option<String> {
    let (id, sig) = token.split_once('.')?;
    if !valid_id(id) {
        return None;
    }
    let sig = URL_SAFE_NO_PAD.decode(sig).ok().filter(|sig| sig.len() == SIG_BYTES)?;
    mac(key, &format!("guest:{id}")).verify_truncated_left(&sig).ok()?;
    Some(id.to_owned())
}

pub(crate) fn ip_hash_with(key: &Key, ip: &str) -> Option<String> {
    let ip = ip.trim();
    if ip.is_empty() || ip == "?" {
        return None;
    }
    let sum = mac(key, &format!("ip:{ip}")).finalize().into_bytes();
    let hex: String = sum.iter().map(|b| format!("{b:02x}")).collect();
    Some(hex[..IP_HASH_CHARS].to_owned())
}

pub(crate) fn net_of(ip: &str) -> Option<String> {
    let ip: std::net::IpAddr = ip.trim().parse().ok()?;
    Some(match ip {
        std::net::IpAddr::V4(v4) => format!("{v4}/32"),
        std::net::IpAddr::V6(v6) => match v6.to_ipv4_mapped() {
            Some(v4) => format!("{v4}/32"),
            None => format!("{}/64", std::net::Ipv6Addr::from(u128::from(v6) & (u128::MAX << 64))),
        },
    })
}

pub(crate) fn net_hash_with(key: &Key, ip: &str) -> Option<String> {
    let net = net_of(ip)?;
    let sum = mac(key, &format!("net:{net}")).finalize().into_bytes();
    let hex: String = sum.iter().map(|b| format!("{b:02x}")).collect();
    Some(hex[..IP_HASH_CHARS].to_owned())
}

pub(crate) async fn net_hash(db: &PgPool, ip: &str) -> Result<Option<String>, sqlx::Error> {
    if net_of(ip).is_none() {
        return Ok(None);
    }
    Ok(net_hash_with(key(db).await?, ip))
}

fn settle(key: &Key, token: Option<&str>) -> (String, String) {
    if let Some((token, id)) = token.and_then(|t| verify_with(key, t).map(|id| (t.to_owned(), id))) {
        return (token, id);
    }
    let token = mint_with(key);
    let id = token.split_once('.').map(|(id, _)| id.to_owned()).unwrap_or_default();
    (token, id)
}

pub(crate) async fn identify(db: &PgPool, token: Option<&str>, nick: &str, ip: &str) -> Result<Guest, sqlx::Error> {
    let key = key(db).await?;
    let (token, id) = settle(key, token);
    let ip_hash = ip_hash_with(key, ip);
    sqlx::query(
        "INSERT INTO chat_guests (id, nick, ip_hash) VALUES ($1, $2, $3)
         ON CONFLICT (id) DO UPDATE SET nick = EXCLUDED.nick, ip_hash = COALESCE(EXCLUDED.ip_hash, chat_guests.ip_hash), seen_at = now()",
    )
    .bind(&id)
    .bind(nick)
    .bind(&ip_hash)
    .execute(db)
    .await?;
    Ok(Guest { id, ip_hash, token })
}

pub(crate) async fn peek(db: &PgPool, token: &str, ip: &str) -> Result<Option<(String, Option<String>)>, sqlx::Error> {
    let key = key(db).await?;
    Ok(verify_with(key, token).map(|id| (id, ip_hash_with(key, ip))))
}

pub(crate) async fn known(db: &PgPool, id: &str) -> Result<Option<(String, Option<String>)>, sqlx::Error> {
    if !valid_id(id) {
        return Ok(None);
    }
    sqlx::query_as("SELECT nick, ip_hash FROM chat_guests WHERE id = $1").bind(id).fetch_optional(db).await
}

#[cfg(test)]
mod tests {
    use super::*;

    const KEY_A: Key = [7; 32];
    const KEY_B: Key = [9; 32];

    #[test]
    fn a_minted_token_verifies_to_its_id() {
        let token = mint_with(&KEY_A);
        let (id, _) = token.split_once('.').unwrap();
        assert!(valid_id(id), "{id}");
        assert_eq!(verify_with(&KEY_A, &token).as_deref(), Some(id));
        assert_ne!(mint_with(&KEY_A), token, "every mint is a new guest");
    }

    #[test]
    fn a_tampered_token_does_not_verify() {
        let token = mint_with(&KEY_A);
        let (id, sig) = token.split_once('.').unwrap();
        let other = mint_with(&KEY_A);
        let (other_id, other_sig) = other.split_once('.').unwrap();
        assert_eq!(verify_with(&KEY_A, &format!("{other_id}.{sig}")), None, "a known id with another's signature");
        assert_eq!(verify_with(&KEY_A, &format!("{id}.{other_sig}")), None);
        assert_eq!(verify_with(&KEY_B, &token), None, "signed with another key");
        let mut flipped = sig.to_owned().into_bytes();
        flipped[0] = if flipped[0] == b'A' { b'B' } else { b'A' };
        assert_eq!(verify_with(&KEY_A, &format!("{id}.{}", String::from_utf8(flipped).unwrap())), None);
        assert_eq!(verify_with(&KEY_A, id), None, "an id alone proves nothing");
        assert_eq!(verify_with(&KEY_A, &format!("{id}.")), None);
        assert_eq!(verify_with(&KEY_A, &format!("{id}.{}", &sig[..sig.len() - 2])), None, "a short signature");
        assert_eq!(verify_with(&KEY_A, ""), None);
        assert_eq!(verify_with(&KEY_A, &format!("x{id}.{sig}")), None);
    }

    #[test]
    fn an_ip_hash_is_stable_keyed_and_never_the_ip() {
        let ip = "203.0.113.7";
        let hash = ip_hash_with(&KEY_A, ip).unwrap();
        assert_eq!(hash.len(), IP_HASH_CHARS);
        assert!(hash.bytes().all(|b| b.is_ascii_hexdigit()));
        assert_eq!(ip_hash_with(&KEY_A, ip).as_deref(), Some(hash.as_str()));
        assert_ne!(ip_hash_with(&KEY_B, ip).as_deref(), Some(hash.as_str()), "another key, another hash");
        assert_ne!(ip_hash_with(&KEY_A, "203.0.113.8").as_deref(), Some(hash.as_str()));
        assert!(!hash.contains(ip));
        assert_eq!(ip_hash_with(&KEY_A, "?"), None, "no ip, no hash");
        assert_eq!(ip_hash_with(&KEY_A, ""), None);
    }

    #[test]
    fn a_net_hash_is_stable_keyed_and_never_the_ip() {
        let ip = "203.0.113.7";
        let hash = net_hash_with(&KEY_A, ip).unwrap();
        assert_eq!(hash.len(), IP_HASH_CHARS);
        assert!(hash.bytes().all(|b| b.is_ascii_hexdigit()));
        assert_eq!(net_hash_with(&KEY_A, ip).as_deref(), Some(hash.as_str()));
        assert_eq!(net_hash_with(&KEY_A, " 203.0.113.7 ").as_deref(), Some(hash.as_str()));
        assert_ne!(net_hash_with(&KEY_B, ip).as_deref(), Some(hash.as_str()), "another key, another hash");
        assert_ne!(net_hash_with(&KEY_A, "203.0.113.8").as_deref(), Some(hash.as_str()), "ipv4 is the /32");
        assert_ne!(ip_hash_with(&KEY_A, ip).as_deref(), Some(hash.as_str()), "a net hash is not an ip hash");
        assert!(!hash.contains(ip));
        assert!(!hash.contains("203"));
    }

    #[test]
    fn a_net_hash_is_none_without_an_ip() {
        assert_eq!(net_hash_with(&KEY_A, "?"), None);
        assert_eq!(net_hash_with(&KEY_A, ""), None);
        assert_eq!(net_hash_with(&KEY_A, "   "), None);
        assert_eq!(net_hash_with(&KEY_A, "not an ip"), None);
        assert_eq!(net_hash_with(&KEY_A, "203.0.113.7:443"), None);
        assert_eq!(net_hash_with(&KEY_A, "10.0.0.0/8"), None);
    }

    #[test]
    fn ipv6_neighbours_in_one_64_share_a_net_hash() {
        let a = net_hash_with(&KEY_A, "2001:db8:1:2::1").unwrap();
        let b = net_hash_with(&KEY_A, "2001:db8:1:2:ffff:ffff:ffff:ffff").unwrap();
        let other = net_hash_with(&KEY_A, "2001:db8:1:3::1").unwrap();
        assert_eq!(a, b, "same /64");
        assert_ne!(a, other, "another /64");
        assert_ne!(net_hash_with(&KEY_B, "2001:db8:1:2::1").unwrap(), a);
        assert_eq!(net_of("2001:db8:1:2:abcd::9").as_deref(), Some("2001:db8:1:2::/64"));
        assert!(!a.contains("2001"));
    }

    #[test]
    fn an_ipv4_mapped_ipv6_is_its_ipv4() {
        assert_eq!(net_of("::ffff:203.0.113.7").as_deref(), Some("203.0.113.7/32"));
        assert_eq!(net_hash_with(&KEY_A, "::ffff:203.0.113.7"), net_hash_with(&KEY_A, "203.0.113.7"));
        assert_ne!(net_hash_with(&KEY_A, "::ffff:203.0.113.8"), net_hash_with(&KEY_A, "203.0.113.7"));
    }
}
