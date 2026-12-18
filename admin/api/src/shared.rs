use axum::extract::State;
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::Deserialize;
use serde_json::json;

use crate::accounts::{self, Level, PasswordChange, Row, Site, NO_ACCESS};
use crate::audit::line;
use crate::auth;
use crate::{private, App, Refusal};

pub(crate) const WRONG: &str = "wrong username or password";
const SIGNED_OUT: &str = "signed out";

pub(crate) fn signed_out() -> Refusal {
    Refusal(StatusCode::UNAUTHORIZED, SIGNED_OUT, "login")
}

pub(crate) fn no_access() -> Refusal {
    Refusal(StatusCode::FORBIDDEN, NO_ACCESS, "login")
}

#[derive(Deserialize)]
pub(crate) struct Login {
    username: String,
    password: String,
}

pub(crate) async fn failed_login(app: &App, headers: &HeaderMap, username: &str, site: Site, reason: Option<&str>) {
    let mut entry = line("", headers, "login.failed");
    entry["username"] = json!(accounts::shown_name(username));
    entry["site"] = json!(site.as_str());
    if let Some(why) = reason {
        entry["reason"] = json!(why);
    }
    app.audit.try_write(&entry).await;
}

pub(crate) async fn logged_in(app: &App, headers: &HeaderMap, name: &str, site: Site) {
    let mut entry = line(name, headers, "login");
    entry["username"] = json!(name);
    entry["site"] = json!(site.as_str());
    app.audit.try_write(&entry).await;
}

pub(crate) async fn login(State(app): State<App>, headers: HeaderMap, body: Option<Json<Login>>) -> Result<Response, Refusal> {
    let Some(Json(body)) = body else {
        return Err(Refusal(StatusCode::BAD_REQUEST, "username and password needed", "login"));
    };
    auth::too_many_fails(&app, &headers, &body.username).await?;
    let Some(row) = accounts::check(&app.accounts, &body.username, &body.password).await? else {
        auth::count_fail(&app, &headers, &body.username).await?;
        failed_login(&app, &headers, &body.username, Site::Stats, None).await;
        log::warn!("a failed stats login from {}", auth::client_ip(&headers));
        return Err(Refusal(StatusCode::UNAUTHORIZED, WRONG, "login"));
    };
    if row.stats == Level::None {
        failed_login(&app, &headers, &row.username, Site::Stats, Some(NO_ACCESS)).await;
        return Err(no_access());
    }
    app.accounts.touch(row.id).await;
    let token = auth::open_shared(&app, row.id, row.generation).await?;
    logged_in(&app, &headers, &row.username, Site::Stats).await;
    log::info!("{} logged in to stats from {}", row.username, auth::client_ip(&headers));
    Ok(private(Json(json!({ "token": token, "username": row.username, "level": row.stats })).into_response()))
}

#[derive(Deserialize)]
pub(crate) struct Token {
    token: String,
}

pub(crate) async fn holder(app: &App, token: &str) -> Result<Row, Refusal> {
    let Some((id, generation)) = auth::shared_mark(app, token).await? else {
        return Err(signed_out());
    };
    app.accounts
        .by_id(id)
        .await?
        .filter(|r| accounts::session_holds(r.generation, generation, r.revoked_at.is_some()) && r.stats != Level::None)
        .ok_or_else(signed_out)
}

pub(crate) async fn session(State(app): State<App>, body: Option<Json<Token>>) -> Result<Response, Refusal> {
    let Some(Json(body)) = body else { return Err(signed_out()) };
    let row = holder(&app, &body.token).await?;
    Ok(private(Json(json!({ "username": row.username, "level": row.stats })).into_response()))
}

#[derive(Deserialize)]
pub(crate) struct Password {
    token: String,
    #[serde(flatten)]
    change: PasswordChange,
}

pub(crate) async fn password(State(app): State<App>, headers: HeaderMap, body: Option<Json<Password>>) -> Result<Response, Refusal> {
    let Some(Json(body)) = body else { return Err(signed_out()) };
    let row = holder(&app, &body.token).await?;
    let next = accounts::change_own(&app, &headers, &row, &body.change, Site::Stats).await?;
    auth::close_shared(&app, &body.token).await?;
    let token = auth::open_shared(&app, row.id, next).await?;
    Ok(private(Json(json!({ "token": token, "username": row.username, "level": row.stats })).into_response()))
}

pub(crate) async fn logout(State(app): State<App>, body: Option<Json<Token>>) -> Result<Response, Refusal> {
    if let Some(Json(body)) = body {
        auth::close_shared(&app, &body.token).await?;
    }
    Ok(private(StatusCode::NO_CONTENT.into_response()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::accounts::tests::{add, body as read, owner};
    use crate::test_app;

    fn from(ip: &str) -> HeaderMap {
        let mut h = HeaderMap::new();
        h.insert("x-forwarded-for", ip.parse().unwrap());
        h
    }

    async fn log_in(app: &App, ip: &str, username: &str, password: &str) -> Result<serde_json::Value, Refusal> {
        let res = login(State(app.clone()), from(ip), Some(Json(Login { username: username.into(), password: password.into() }))).await?;
        Ok(read(res).await.1)
    }

    async fn ask(app: &App, token: &str) -> Result<serde_json::Value, Refusal> {
        Ok(read(session(State(app.clone()), Some(Json(Token { token: token.into() }))).await?).await.1)
    }

    async fn change(app: &App, token: &str, old: &str, new: &str, confirm: &str) -> Result<serde_json::Value, Refusal> {
        let body = Password { token: token.into(), change: PasswordChange { old: old.into(), new: new.into(), confirm: confirm.into() } };
        Ok(read(password(State(app.clone()), from("10.8.0.1"), Some(Json(body))).await?).await.1)
    }

    #[tokio::test]
    async fn stats_logs_in_through_admin_and_its_token_follows_the_row() {
        let (app, dir) = test_app();
        let billy = owner(&app).await;
        let pw = "pl-gina-password-1";
        let (id, _) = add(&app, &billy, "pl-gina", Some(pw), Level::None, Level::Edit).await.unwrap();

        let got = log_in(&app, "198.51.100.1", "PL-Gina", pw).await.unwrap();
        assert_eq!((got["username"].clone(), got["level"].clone()), (json!("pl-gina"), json!("edit")));
        let token = got["token"].as_str().unwrap().to_owned();
        assert!(auth::is_token(&token));
        assert!(app.kv.get(&auth::shared_key(&token)).await.unwrap().is_some_and(|m| m == auth::account_mark(id, 0)), "kept as the sha-256 of the token");
        assert!(app.kv.get(&format!("adminsite:shared:{token}")).await.unwrap().is_none(), "never the token itself");
        assert_eq!(ask(&app, &token).await.unwrap(), json!({ "username": "pl-gina", "level": "edit" }));

        let err = log_in(&app, "198.51.100.1", "pl-gina", "pl-wrong-password").await.unwrap_err();
        assert_eq!((err.0, err.1), (StatusCode::UNAUTHORIZED, WRONG));
        let err = log_in(&app, "198.51.100.1", "pl-nobody", pw).await.unwrap_err();
        assert_eq!((err.0, err.1), (StatusCode::UNAUTHORIZED, WRONG), "a missing name looks the same");
        let err = log_in(&app, "198.51.100.1", &app.login.user, &app.login.password).await.unwrap_err();
        assert_eq!(err.0, StatusCode::UNAUTHORIZED, "the admin env login is not a stats login");

        let levels = |admin: Level, stats: Level| crate::accounts::set_levels(State(app.clone()), billy.clone(), axum::extract::Path(id.to_string()), Some(Json(crate::accounts::tests::levels(admin, stats))));
        levels(Level::Edit, Level::View).await.unwrap();
        assert_eq!(ask(&app, &token).await.unwrap()["level"], "view", "a level change shows on the next check");
        levels(Level::Edit, Level::None).await.unwrap();
        assert_eq!(ask(&app, &token).await.unwrap_err().0, StatusCode::UNAUTHORIZED, "stats none ends the stats session");
        let err = log_in(&app, "198.51.100.2", "pl-gina", pw).await.unwrap_err();
        assert_eq!((err.0, err.1), (StatusCode::FORBIDDEN, NO_ACCESS), "a right password with stats none");
        let err = log_in(&app, "198.51.100.2", "pl-gina", "pl-wrong-password").await.unwrap_err();
        assert_eq!(err.0, StatusCode::UNAUTHORIZED, "a wrong password with stats none is still the plain 401");
        levels(Level::Edit, Level::View).await.unwrap();
        assert!(ask(&app, &token).await.is_ok());

        crate::accounts::reset(State(app.clone()), billy.clone(), axum::extract::Path(id.to_string()), Some(Json(crate::accounts::tests::typed("pl-gina-password-2")))).await.unwrap();
        assert_eq!(ask(&app, &token).await.unwrap_err().0, StatusCode::UNAUTHORIZED, "a new generation ends it");
        let token = log_in(&app, "198.51.100.3", "pl-gina", "pl-gina-password-2").await.unwrap()["token"].as_str().unwrap().to_owned();
        crate::accounts::remove(State(app.clone()), billy.clone(), axum::extract::Path(id.to_string())).await.unwrap();
        assert_eq!(ask(&app, &token).await.unwrap_err().0, StatusCode::UNAUTHORIZED, "removed ends it");
        assert_eq!(log_in(&app, "198.51.100.3", "pl-gina", "pl-gina-password-2").await.unwrap_err().0, StatusCode::UNAUTHORIZED);
        assert_eq!(ask(&app, "nope").await.unwrap_err().0, StatusCode::UNAUTHORIZED);

        let lines = app.audit.find(&crate::audit::Filter::default()).await.unwrap().rows;
        let logins: Vec<String> = lines.iter().rev().filter(|l| l["action"].as_str().unwrap().starts_with("login")).map(|l| format!("{} {}", l["action"].as_str().unwrap(), l["site"].as_str().unwrap())).collect();
        assert_eq!(logins, ["login stats", "login.failed stats", "login.failed stats", "login.failed stats", "login.failed stats", "login.failed stats", "login stats", "login.failed stats"]);
        assert!(!serde_json::to_string(&lines).unwrap().contains(&token), "no token in the log");
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test]
    async fn stats_logins_share_the_lockout_per_address_and_per_name() {
        let (app, _dir) = test_app();
        let billy = owner(&app).await;
        add(&app, &billy, "pl-hal", Some("pl-hal-password-1"), Level::View, Level::View).await.unwrap();
        for _ in 0..10 {
            assert_eq!(log_in(&app, "198.51.100.9", "pl-hal", "pl-wrong-password").await.unwrap_err().0, StatusCode::UNAUTHORIZED);
        }
        assert_eq!(log_in(&app, "198.51.100.9", "pl-hal", "pl-hal-password-1").await.unwrap_err().0, StatusCode::TOO_MANY_REQUESTS);
        assert_eq!(log_in(&app, "198.51.100.10", "pl-hal", "pl-hal-password-1").await.unwrap_err().0, StatusCode::TOO_MANY_REQUESTS, "the name is locked from any address");
        let err = crate::log_in_for_test(&app, "198.51.100.11", "pl-hal", "pl-hal-password-1").await.unwrap_err();
        assert_eq!(err.0, StatusCode::TOO_MANY_REQUESTS, "and on admin too");
    }

    #[tokio::test]
    async fn a_stats_password_change_swaps_the_token_and_ends_the_others() {
        let (app, dir) = test_app();
        let billy = owner(&app).await;
        let old = "pl-ivy-password-1";
        add(&app, &billy, "pl-ivy", Some(old), Level::View, Level::View).await.unwrap();
        let mine = log_in(&app, "198.51.100.4", "pl-ivy", old).await.unwrap()["token"].as_str().unwrap().to_owned();
        let other = log_in(&app, "198.51.100.5", "pl-ivy", old).await.unwrap()["token"].as_str().unwrap().to_owned();
        let admin_side = crate::accounts::tests::account_session(&app, "pl-ivy", old).await.unwrap();
        let new = "pl-ivy-password-2";

        assert_eq!(change(&app, &mine, "pl-wrong-password", new, new).await.unwrap_err().1, crate::accounts::WRONG_PASSWORD);
        assert_eq!(change(&app, &mine, old, new, "pl-ivy-password-3").await.unwrap_err().1, crate::accounts::MISMATCH);
        assert_eq!(change(&app, "nope", old, new, new).await.unwrap_err().0, StatusCode::UNAUTHORIZED);
        let fresh = change(&app, &mine, old, new, new).await.unwrap()["token"].as_str().unwrap().to_owned();
        assert_ne!(fresh, mine);
        assert_eq!(ask(&app, &fresh).await.unwrap()["username"], "pl-ivy");
        for gone in [&mine, &other] {
            assert_eq!(ask(&app, gone).await.unwrap_err().0, StatusCode::UNAUTHORIZED);
        }
        assert!(auth::signed_in_as(&app, &admin_side).await.unwrap().is_none(), "the admin session of that user ends too");
        assert!(log_in(&app, "198.51.100.4", "pl-ivy", new).await.is_ok());

        let res = logout(State(app.clone()), Some(Json(Token { token: fresh.clone() }))).await.unwrap();
        assert_eq!(res.status(), StatusCode::NO_CONTENT);
        assert_eq!(ask(&app, &fresh).await.unwrap_err().0, StatusCode::UNAUTHORIZED);
        assert_eq!(logout(State(app.clone()), None).await.unwrap().status(), StatusCode::NO_CONTENT);

        let changed = app.audit.find(&crate::audit::Filter::default()).await.unwrap().rows.into_iter().find(|l| l["action"] == "account.password_changed").unwrap();
        assert_eq!((changed["site"].clone(), changed["actor"].clone()), (json!("stats"), json!("pl-ivy")));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test]
    async fn a_broken_session_store_is_a_503_not_a_pass() {
        let (mut app, _dir) = test_app();
        app.kv = crate::github::Kv::Broken;
        assert_eq!(ask(&app, &crate::github::random_hex()).await.unwrap_err().0, StatusCode::SERVICE_UNAVAILABLE);
        assert_eq!(log_in(&app, "198.51.100.6", "pl-x", "pl-y").await.unwrap_err().0, StatusCode::SERVICE_UNAVAILABLE);
    }
}
