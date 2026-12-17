use hmac::{Hmac, Mac};
use sha2::Sha256;
use sqlx::PgPool;
use tokio::sync::OnceCell;

type Key = [u8; 32];
type HmacSha256 = Hmac<Sha256>;

const IP_HASH_CHARS: usize = 32;

static KEY: OnceCell<Key> = OnceCell::const_new();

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

pub(crate) fn inet_of(ip: &str) -> Option<String> {
    let ip: std::net::IpAddr = ip.trim().parse().ok()?;
    Some(match ip {
        std::net::IpAddr::V6(v6) => v6.to_ipv4_mapped().map_or_else(|| v6.to_string(), |v4| v4.to_string()),
        std::net::IpAddr::V4(v4) => v4.to_string(),
    })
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

#[cfg(test)]
mod tests {
    use super::*;

    const KEY_A: Key = [7; 32];
    const KEY_B: Key = [9; 32];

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
    fn an_inet_is_the_plain_ip_and_a_mapped_ipv6_is_its_ipv4() {
        assert_eq!(inet_of("203.0.113.7").as_deref(), Some("203.0.113.7"));
        assert_eq!(inet_of(" ::ffff:203.0.113.7 ").as_deref(), Some("203.0.113.7"));
        assert_eq!(inet_of("2001:db8::1").as_deref(), Some("2001:db8::1"));
        assert_eq!(inet_of("?"), None);
        assert_eq!(inet_of(""), None);
        assert_eq!(inet_of("10.0.0.0/8"), None);
    }

    #[test]
    fn an_ipv4_mapped_ipv6_is_its_ipv4() {
        assert_eq!(net_of("::ffff:203.0.113.7").as_deref(), Some("203.0.113.7/32"));
        assert_eq!(net_hash_with(&KEY_A, "::ffff:203.0.113.7"), net_hash_with(&KEY_A, "203.0.113.7"));
        assert_ne!(net_hash_with(&KEY_A, "::ffff:203.0.113.8"), net_hash_with(&KEY_A, "203.0.113.7"));
    }
}
