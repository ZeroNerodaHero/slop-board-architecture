use axum::extract::State;
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::Deserialize;
use serde_json::json;

use crate::accounts::{self, Level, Row, Site, NO_ACCESS};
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

    async fn ask(app: &App, token: &str) -> Result<serde_json::Value, Refusal> {
        Ok(read(session(State(app.clone()), Some(Json(Token { token: token.into() }))).await?).await.1)
    }

    #[tokio::test]
    async fn stats_can_no_longer_sign_in_or_change_a_password_through_admin() {
        let (app, dir) = test_app();
        let base = {
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            let addr = listener.local_addr().unwrap();
            let router = crate::router(app.clone());
            tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
            format!("http://{addr}")
        };
        let c = reqwest::Client::new();
        let unknown = c.post(format!("{base}/api/shared/no-such-route")).json(&json!({})).send().await.unwrap();
        let unknown = (unknown.status(), unknown.text().await.unwrap());
        for (path, body) in [("/api/shared/login", json!({ "username": "pl-gina", "password": "pl-gina-password-1" })), ("/api/shared/password", json!({ "token": "x", "old": "a", "new": "b", "confirm": "b" }))] {
            let res = c.post(format!("{base}{path}")).json(&body).send().await.unwrap();
            assert_eq!((res.status(), res.text().await.unwrap()), unknown, "{path} is gone");
        }
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test]
    async fn a_shared_token_follows_its_row_and_logs_out() {
        let (app, dir) = test_app();
        let billy = owner(&app).await;
        let (id, _) = add(&app, &billy, "pl-gina", Some("pl-gina-password-1"), Level::None, Level::Edit).await.unwrap();
        let token = auth::open_shared(&app, id, 0).await.unwrap();
        assert_eq!(ask(&app, &token).await.unwrap(), json!({ "username": "pl-gina", "level": "edit" }));
        let levels = |admin: Level, stats: Level| crate::accounts::set_levels(State(app.clone()), billy.clone(), axum::extract::Path(id.to_string()), Some(Json(crate::accounts::tests::levels(admin, stats))));
        levels(Level::Edit, Level::None).await.unwrap();
        assert_eq!(ask(&app, &token).await.unwrap_err().0, StatusCode::UNAUTHORIZED, "stats none ends it");
        levels(Level::Edit, Level::View).await.unwrap();
        assert_eq!(ask(&app, &token).await.unwrap()["level"], "view");
        assert_eq!(logout(State(app.clone()), Some(Json(Token { token: token.clone() }))).await.unwrap().status(), StatusCode::NO_CONTENT);
        assert_eq!(ask(&app, &token).await.unwrap_err().0, StatusCode::UNAUTHORIZED);
        assert_eq!(logout(State(app.clone()), None).await.unwrap().status(), StatusCode::NO_CONTENT);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test]
    async fn a_broken_session_store_is_a_503_not_a_pass() {
        let (mut app, _dir) = test_app();
        app.kv = crate::github::Kv::Broken;
        assert_eq!(ask(&app, &crate::github::random_hex()).await.unwrap_err().0, StatusCode::SERVICE_UNAVAILABLE);
    }
}
