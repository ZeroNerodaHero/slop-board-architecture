use axum::extract::{Path, State};
use axum::http::{HeaderMap, StatusCode};
use axum::response::Response;
use chrono::{DateTime, Utc};
use serde_json::{json, Value};
use sqlx::Row;
use uuid::Uuid;

use crate::search::private;
use crate::{signed_in, App, Refusal};

const MAX_ABOUT_CHARS: usize = 2000;

pub(crate) fn user_id(raw: &str) -> Result<Uuid, Refusal> {
    Uuid::parse_str(raw.trim()).map_err(|_| Refusal(StatusCode::BAD_REQUEST, "not a user id", "user"))
}

pub(crate) fn no_user() -> Refusal {
    Refusal(StatusCode::NOT_FOUND, "no such user", "user")
}

fn clip(s: String, n: usize) -> String {
    if s.chars().count() <= n {
        s
    } else {
        s.chars().take(n).collect()
    }
}

pub(crate) fn mask_email(email: &str) -> String {
    let Some((local, domain)) = email.split_once('@') else {
        return "****".to_string();
    };
    let keep = if local.chars().count() > 3 { 3 } else { 1 };
    let head: String = local.chars().take(keep).collect();
    format!("{head}****@{domain}")
}

pub(crate) async fn detail(State(app): State<App>, headers: HeaderMap, Path(id): Path<String>) -> Result<Response, Refusal> {
    signed_in(&app, &headers).await?;
    let id = user_id(&id)?;
    let Some(u) = sqlx::query(
        "SELECT u.id, u.name, u.bio, u.about, u.status, u.created_at, u.renamed_at, u.groups_cap,
                (EXTRACT(EPOCH FROM u.avatar_at))::bigint AS avatar,
                (SELECT max(l.last_seen) FROM logins l WHERE l.user_id = u.id) AS last_seen
         FROM users u WHERE u.id = $1",
    )
    .bind(id)
    .fetch_optional(&app.db)
    .await?
    else {
        return Err(no_user());
    };

    let oauth: Vec<Value> = sqlx::query("SELECT provider, display_name, email, created_at FROM oauth_identities WHERE user_id = $1 ORDER BY created_at")
        .bind(id)
        .fetch_all(&app.db)
        .await?
        .iter()
        .map(|r| {
            json!({
                "provider": r.get::<String, _>("provider"),
                "display_name": r.get::<Option<String>, _>("display_name"),
                "email": r.get::<Option<String>, _>("email").map(|e| mask_email(&e)),
                "linked_at": r.get::<DateTime<Utc>, _>("created_at"),
            })
        })
        .collect();

    let groups: Vec<Value> = sqlx::query(
        "SELECT m.group_name, g.title, g.badge, g.color, (EXTRACT(EPOCH FROM g.icon_at))::bigint AS icon, m.owner, m.is_primary, m.joined_at,
                COALESCE((SELECT json_agg(json_build_object('id', r.id, 'name', r.name, 'color', r.color) ORDER BY r.name)
                          FROM role_members rm JOIN roles r ON r.id = rm.role_id
                          WHERE rm.user_id = m.user_id AND r.group_name = m.group_name), '[]'::json) AS roles
         FROM memberships m JOIN groups g ON g.name = m.group_name
         WHERE m.user_id = $1
         ORDER BY m.is_primary DESC, m.joined_at",
    )
    .bind(id)
    .fetch_all(&app.db)
    .await?
    .iter()
    .map(|r| {
        json!({
            "name": r.get::<String, _>("group_name"),
            "title": r.get::<Option<String>, _>("title"),
            "badge": r.get::<String, _>("badge"),
            "color": r.get::<String, _>("color"),
            "icon": r.get::<Option<i64>, _>("icon"),
            "owner": r.get::<bool, _>("owner"),
            "primary": r.get::<bool, _>("is_primary"),
            "joined_at": r.get::<DateTime<Utc>, _>("joined_at"),
            "roles": r.get::<Value, _>("roles"),
        })
    })
    .collect();
    let primary = groups.iter().find(|g| g["primary"] == true).map(|g| g["name"].clone());

    let bans: Vec<Value> = sqlx::query(
        "SELECT b.group_name, b.reason, b.banned_at, by_s.name AS by_name
         FROM bans b LEFT JOIN users by_s ON by_s.id = b.by_id
         WHERE b.user_id = $1 ORDER BY b.banned_at DESC",
    )
    .bind(id)
    .fetch_all(&app.db)
    .await?
    .iter()
    .map(|r| json!({ "group": r.get::<String, _>("group_name"), "reason": r.get::<String, _>("reason"), "at": r.get::<DateTime<Utc>, _>("banned_at"), "by": r.get::<Option<String>, _>("by_name") }))
    .collect();

    let timeouts: Vec<Value> = sqlx::query("SELECT group_name, until, reason FROM timeouts WHERE user_id = $1 AND until > now() ORDER BY until DESC")
        .bind(id)
        .fetch_all(&app.db)
        .await?
        .iter()
        .map(|r| json!({ "group": r.get::<String, _>("group_name"), "until": r.get::<DateTime<Utc>, _>("until"), "reason": r.get::<String, _>("reason") }))
        .collect();

    let counts = sqlx::query(
        "SELECT (SELECT count(*) FROM chat_lines WHERE user_id = $1) AS messages,
                (SELECT count(*) FROM dms WHERE from_id = $1) AS dms_sent,
                (SELECT count(*) FROM dms WHERE to_id = $1) AS dms_received,
                (SELECT count(*) FROM follows WHERE followed_id = $1) AS followers,
                (SELECT count(*) FROM follows WHERE follower_id = $1) AS following",
    )
    .bind(id)
    .fetch_one(&app.db)
    .await?;

    let audit = app.audit.for_target(id).await;

    Ok(private(json!({
        "user": {
            "id": u.get::<Uuid, _>("id"),
            "name": u.get::<String, _>("name"),
            "bio": u.get::<String, _>("bio"),
            "about": clip(u.get::<String, _>("about"), MAX_ABOUT_CHARS),
            "status": u.get::<String, _>("status"),
            "created_at": u.get::<DateTime<Utc>, _>("created_at"),
            "renamed_at": u.get::<Option<DateTime<Utc>>, _>("renamed_at"),
            "last_seen": u.get::<Option<DateTime<Utc>>, _>("last_seen"),
            "avatar": u.get::<Option<i64>, _>("avatar"),
            "groups_cap": u.get::<Option<i32>, _>("groups_cap"),
        },
        "groups_cap_default": app.groups_per_owner,
        "owned_groups": groups.iter().filter(|g| g["owner"] == true).count(),
        "oauth": oauth,
        "primary": primary,
        "groups": groups,
        "bans": bans,
        "timeouts": timeouts,
        "counts": {
            "messages": counts.get::<i64, _>("messages"),
            "dms_sent": counts.get::<i64, _>("dms_sent"),
            "dms_received": counts.get::<i64, _>("dms_received"),
            "followers": counts.get::<i64, _>("followers"),
            "following": counts.get::<i64, _>("following"),
            "groups": groups.len(),
        },
        "audit": audit,
    })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ids_are_checked() {
        assert!(user_id("not-a-uuid").is_err());
        assert!(user_id(" 28d3dfdd-434d-4e41-9b7e-1f2a3b4c5d6e ").is_ok());
    }

    #[test]
    fn emails_are_masked() {
        assert_eq!(mask_email("billyz404meter@gmail.com"), "bil****@gmail.com");
        assert_eq!(mask_email("abcd@x.io"), "abc****@x.io");
        assert_eq!(mask_email("abc@x.io"), "a****@x.io");
        assert_eq!(mask_email("a@x.io"), "a****@x.io");
        assert_eq!(mask_email("@x.io"), "****@x.io");
        assert_eq!(mask_email("nope"), "****");
        assert_eq!(mask_email("éüñö@x.io"), "éüñ****@x.io");
    }
}
