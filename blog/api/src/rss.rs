use axum::extract::State;
use axum::http::header;
use axum::response::{IntoResponse, Response};
use chrono::{DateTime, Utc};
use sqlx::FromRow;

use crate::posts::ApiError;
use crate::App;

#[derive(FromRow)]
struct Row {
    slug: String,
    title: String,
    description: String,
    published_at: Option<DateTime<Utc>>,
    updated_at: DateTime<Utc>,
}

pub async fn feed(State(app): State<App>) -> Result<Response, ApiError> {
    let rows: Vec<Row> = sqlx::query_as(
        "SELECT slug, title, description, published_at, updated_at FROM blog_posts
         WHERE published_at IS NOT NULL AND published_at <= NOW()
         ORDER BY published_at DESC LIMIT 50",
    )
    .fetch_all(&app.db)
    .await?;
    let site = &app.public_url;
    let mut xml = String::from("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<rss version=\"2.0\">\n<channel>\n");
    xml.push_str(&format!("<title>{}</title>\n", esc("nodentity blog")));
    xml.push_str(&format!("<link>{}</link>\n", esc(site)));
    xml.push_str("<description>tech writing</description>\n");
    for row in rows {
        let link = format!("{site}/{}", row.slug);
        let date = row.published_at.unwrap_or(row.updated_at);
        xml.push_str("<item>\n");
        xml.push_str(&format!("<title>{}</title>\n", esc(&row.title)));
        xml.push_str(&format!("<link>{}</link>\n", esc(&link)));
        xml.push_str(&format!("<guid>{}</guid>\n", esc(&link)));
        xml.push_str(&format!("<pubDate>{}</pubDate>\n", date.format("%a, %d %b %Y %H:%M:%S +0000")));
        if !row.description.is_empty() {
            xml.push_str(&format!("<description>{}</description>\n", esc(&row.description)));
        }
        xml.push_str("</item>\n");
    }
    xml.push_str("</channel>\n</rss>");
    let mut res = xml.into_response();
    res.headers_mut()
        .insert(header::CONTENT_TYPE, "application/rss+xml; charset=utf-8".parse().unwrap());
    res.headers_mut()
        .insert(header::CACHE_CONTROL, "public, max-age=300".parse().unwrap());
    Ok(res)
}

fn esc(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}