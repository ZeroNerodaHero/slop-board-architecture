use std::borrow::Cow;
use std::sync::OnceLock;
use std::time::Duration;

use axum::http::StatusCode;
use serde_json::{json, Value};
use sqlx::PgPool;
use tokio::sync::Semaphore;
use uuid::Uuid;

use crate::{ApiError, AppState};

const ENDPOINT: &str = "https://api.openai.com/v1/moderations";
const MODEL: &str = "omni-moderation-latest";
const TIMEOUT: Duration = Duration::from_secs(5);
const RATE_PER_WINDOW: i64 = 40;
const RATE_WINDOW_SECS: i64 = 600;
const MAX_ASK_BYTES: usize = 20_000_000;
const MAX_ASKS_AT_ONCE: usize = 16;
const ASKS_PER_UPLOAD: usize = 4;
const QUEUE_WAIT: Duration = Duration::from_secs(3);
const OWN_WORD: &str = "hello";

static SAMPLING: Semaphore = Semaphore::const_new(2);
static ASKS: Semaphore = Semaphore::const_new(MAX_ASKS_AT_ONCE);

pub(crate) const REJECTED: &str = "image rejected by moderation";
pub(crate) const IMAGE_CHECKS_DOWN: &str = "image checks are down, try again later";
pub(crate) const SLOW_DOWN: &str = "too many uploads, slow down";
pub(crate) const UNCHECKED: &str = "this picture was never checked, send it again";
pub(crate) const TOO_BIG_TO_CHECK: &str = "picture too big to check. 20 mb at most";
pub(crate) const HIDDEN: &str = "hidden";
pub(crate) const NO_NSFW: &str = "no nsfw on this board";
pub(crate) const NO_NSFW_CODE: &str = "no_nsfw";
const MINORS: &str = "sexual/minors";
const LOST_A_FRAME: &str = "lost a frame";
const NO_FRAMES: &str = "no frames";
const TEXT_REJECTED: &str = "text rejected by moderation";
const TEXT_CHECKS_DOWN: &str = "text checks are down, try again later";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum UploadKind {
    Avatar,
    AboutFile,
    GroupIcon,
    GroupBanner,
    Emote,
    ChatImage,
    VideoPoster,
    ShieldImage,
    ShieldPoster,
    ShieldPreview,
    BoardImage { nsfw: bool },
    BoardCard,
    BoardVideo { nsfw: bool },
    BoardPdf,
    BoardText,
    NewsImage,
}

impl UploadKind {
    pub(crate) fn word(self) -> &'static str {
        match self {
            UploadKind::Avatar => "avatar",
            UploadKind::AboutFile => "about_file",
            UploadKind::GroupIcon => "group_icon",
            UploadKind::GroupBanner => "group_banner",
            UploadKind::Emote => "emote",
            UploadKind::ChatImage => "chat_image",
            UploadKind::VideoPoster => "video_poster",
            UploadKind::ShieldImage => "shield_image",
            UploadKind::ShieldPoster => "shield_video",
            UploadKind::ShieldPreview => "shield_preview",
            UploadKind::BoardImage { .. } => "board_image",
            UploadKind::BoardCard => "board_card",
            UploadKind::BoardVideo { .. } => "board_video",
            UploadKind::BoardPdf => "board_pdf",
            UploadKind::BoardText => "board_text",
            UploadKind::NewsImage => "news_image",
        }
    }

    pub(crate) const fn sealed(self) -> bool {
        matches!(self, UploadKind::ShieldImage | UploadKind::ShieldPoster | UploadKind::ShieldPreview)
    }

    const fn on_a_board(self) -> bool {
        matches!(self, UploadKind::BoardImage { .. } | UploadKind::BoardCard | UploadKind::BoardVideo { .. } | UploadKind::BoardPdf | UploadKind::BoardText)
    }

    const fn has_a_switch(self) -> bool {
        matches!(self, UploadKind::BoardImage { .. } | UploadKind::BoardVideo { .. })
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct Policy {
    pub(crate) block_sexual: bool,
    pub(crate) block_graphic: bool,
}

const PUBLIC: Policy = Policy { block_sexual: true, block_graphic: true };
const CHAT: Policy = Policy { block_sexual: false, block_graphic: false };

pub(crate) const fn policy(kind: UploadKind) -> Policy {
    match kind {
        UploadKind::Avatar
        | UploadKind::AboutFile
        | UploadKind::GroupIcon
        | UploadKind::GroupBanner
        | UploadKind::Emote
        | UploadKind::BoardImage { nsfw: false }
        | UploadKind::BoardCard
        | UploadKind::BoardVideo { nsfw: false }
        | UploadKind::BoardPdf
        | UploadKind::BoardText
        | UploadKind::NewsImage => PUBLIC,
        UploadKind::BoardImage { nsfw: true }
        | UploadKind::BoardVideo { nsfw: true }
        | UploadKind::ChatImage
        | UploadKind::VideoPoster
        | UploadKind::ShieldImage
        | UploadKind::ShieldPoster
        | UploadKind::ShieldPreview => CHAT,
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum PlaceKind {
    Group { adult: bool },
    Dm,
}

pub(crate) const fn place_policy(place: PlaceKind) -> Policy {
    match place {
        PlaceKind::Group { adult } => Policy { block_sexual: !adult, block_graphic: false },
        PlaceKind::Dm => CHAT,
    }
}

pub(crate) fn refusal_at(place: PlaceKind, nsfw: bool, graphic: bool, unchecked: bool) -> Option<&'static str> {
    let policy = place_policy(place);
    if unchecked && policy.block_sexual {
        return Some(UNCHECKED);
    }
    let refused = (nsfw && policy.block_sexual) || (graphic && policy.block_graphic);
    refused.then_some(REJECTED)
}

pub(crate) fn sealed_refusal(minors: bool, known_bad: bool) -> Option<&'static str> {
    (minors || known_bad).then_some(REJECTED)
}

fn never_minors(policy: Policy, answer: &Result<Flags, Down>) -> Decision {
    let Ok(f) = answer else { return Decision::Unavailable };
    if sealed_refusal(f.minors, false).is_some() {
        return Decision::Reject { because: vec![MINORS] };
    }
    decide(policy, answer)
}

pub(crate) fn decide_for(kind: UploadKind, answer: &Result<Flags, Down>) -> Decision {
    if kind.sealed() || kind.on_a_board() {
        never_minors(policy(kind), answer)
    } else {
        decide(policy(kind), answer)
    }
}

pub(crate) fn no_nsfw() -> ApiError {
    crate::boards::coded(StatusCode::UNPROCESSABLE_ENTITY, NO_NSFW, NO_NSFW_CODE)
}

fn refusal(kind: UploadKind, because: &[&str]) -> ApiError {
    if kind.has_a_switch() && !because.contains(&MINORS) {
        return no_nsfw();
    }
    ApiError::new(StatusCode::UNPROCESSABLE_ENTITY, REJECTED)
}

pub(crate) async fn known_bad(db: &PgPool, sha: &str) -> Result<bool, sqlx::Error> {
    sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM uploads WHERE sha256 = $1 AND status = 'rejected' AND (kind LIKE 'shield\\_%' OR (categories->>'sexual/minors')::boolean IS TRUE))",
    )
    .bind(sha)
    .fetch_one(db)
    .await
}

pub(crate) fn hidden(nsfw: bool, posted_in_group: bool, group_adult_now: bool, exempt: bool) -> bool {
    nsfw && posted_in_group && !group_adult_now && !exempt
}

pub(crate) const fn roster_public(public: bool, adult: bool) -> bool {
    public && !adult
}

pub(crate) const fn sees_group(public: bool, adult: bool, member: bool, site_admin: bool) -> bool {
    roster_public(public, adult) || member || site_admin
}

pub(crate) const ONLY_OWNER: &str = "only an owner changes this";
pub(crate) const ADMIN_ONLY_OFF: &str = "site admins can only turn adult content off";
pub(crate) const ADULT_LOCKED: &str = "a site admin turned adult content off for this group, so it can't be turned back on";
pub(crate) const ONLY_ADMIN_UNLOCKS: &str = "only a site admin lifts the lock";

pub(crate) fn adult_change(want: bool, owner: bool, site_admin: bool, locked: bool) -> Result<bool, &'static str> {
    match (want, owner, site_admin) {
        (false, _, true) => Ok(true),
        (false, true, false) => Ok(false),
        (true, true, _) if locked => Err(ADULT_LOCKED),
        (true, true, _) => Ok(false),
        (true, false, true) => Err(ADMIN_ONLY_OFF),
        (_, false, false) => Err(ONLY_OWNER),
    }
}

#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Flags {
    pub(crate) sexual: bool,
    pub(crate) minors: bool,
    pub(crate) graphic: bool,
    pub(crate) violence: bool,
    pub(crate) self_harm: bool,
    pub(crate) categories: Value,
    pub(crate) scores: Value,
}

#[derive(Clone, Debug, PartialEq)]
pub(crate) enum Down {
    NoKey,
    NoClient,
    TooBig(usize),
    Busy,
    Unreachable(String),
    Status(u16),
    Malformed(&'static str),
}

#[derive(Clone, Debug, PartialEq)]
pub(crate) enum Decision {
    Accept { nsfw: bool, graphic: bool, logged: Vec<&'static str> },
    Reject { because: Vec<&'static str> },
    Unavailable,
}

pub(crate) fn read_answer(status: u16, body: &str) -> Result<Flags, Down> {
    if !(200..300).contains(&status) {
        return Err(Down::Status(status));
    }
    let v: Value = serde_json::from_str(body).map_err(|_| Down::Malformed("not json"))?;
    let first = v.get("results").and_then(|r| r.get(0)).ok_or(Down::Malformed("no results"))?;
    let categories = first.get("categories").filter(|c| c.is_object()).ok_or(Down::Malformed("no categories"))?;
    let flag = |name: &str| categories.get(name).and_then(Value::as_bool);
    let sexual = flag("sexual").ok_or(Down::Malformed("no sexual"))?;
    let on = |name: &str| flag(name).unwrap_or(false);
    let self_harm = categories.as_object().is_some_and(|m| m.iter().any(|(k, v)| k.starts_with("self-harm") && v.as_bool() == Some(true)));
    Ok(Flags {
        sexual,
        minors: on("sexual/minors"),
        graphic: on("violence/graphic"),
        violence: on("violence"),
        self_harm,
        categories: categories.clone(),
        scores: first.get("category_scores").cloned().unwrap_or(Value::Null),
    })
}

fn works(answer: &Result<Flags, Down>) -> Option<bool> {
    match answer {
        Ok(_) => Some(true),
        Err(Down::TooBig(_) | Down::Busy | Down::Status(400 | 413 | 415 | 422) | Down::Malformed(LOST_A_FRAME | NO_FRAMES)) => None,
        Err(_) => Some(false),
    }
}

pub(crate) fn decide(policy: Policy, answer: &Result<Flags, Down>) -> Decision {
    let Ok(f) = answer else { return Decision::Unavailable };
    let mut because = Vec::new();
    if f.sexual && policy.block_sexual {
        because.push("sexual");
    }
    if f.graphic && policy.block_graphic {
        because.push("violence/graphic");
    }
    if !because.is_empty() {
        return Decision::Reject { because };
    }
    let mut logged = Vec::new();
    if f.sexual {
        logged.push("sexual");
    }
    if f.violence {
        logged.push("violence");
    }
    if f.graphic {
        logged.push("violence/graphic");
    }
    if f.self_harm {
        logged.push("self-harm");
    }
    Decision::Accept { nsfw: f.sexual, graphic: f.graphic, logged }
}

pub(crate) fn enabled() -> bool {
    static ON: OnceLock<bool> = OnceLock::new();
    *ON.get_or_init(|| {
        let on = std::env::var("MODERATION_ENABLED").is_ok_and(|v| flag_on(&v));
        if on {
            log::info!("image moderation on ({MODEL})");
        }
        on
    })
}

fn flag_on(v: &str) -> bool {
    matches!(v.trim().to_ascii_lowercase().as_str(), "true" | "1" | "yes" | "on")
}

pub(crate) fn warn_if_keyless() {
    if enabled() && std::env::var("OPENAI_API_KEY").map_or(true, |k| k.trim().is_empty()) {
        log::warn!("MODERATION_ENABLED is on but OPENAI_API_KEY is not set: every picture upload will be refused with 503");
    }
}

#[cfg(not(test))]
fn address() -> String {
    ENDPOINT.to_owned()
}

#[cfg(test)]
fn address() -> String {
    tests::STAND_IN.lock().unwrap().clone().unwrap_or_else(|| ENDPOINT.to_owned())
}

fn client() -> Option<&'static reqwest::Client> {
    static CLIENT: OnceLock<Option<reqwest::Client>> = OnceLock::new();
    CLIENT
        .get_or_init(|| match reqwest::Client::builder().timeout(TIMEOUT).build() {
            Ok(c) => Some(c),
            Err(e) => {
                log::error!("moderation http client: {e}");
                None
            }
        })
        .as_ref()
}

pub(crate) async fn ask(mime: &str, bytes: &[u8]) -> Result<Flags, Down> {
    if bytes.len() > MAX_ASK_BYTES {
        return Err(Down::TooBig(bytes.len()));
    }
    send("picture check", json!([{ "type": "image_url", "image_url": { "url": format!("data:{mime};base64,{}", base64(bytes)) } }])).await
}

pub(crate) async fn ask_text(text: &str) -> Result<Flags, Down> {
    if text.len() > MAX_ASK_BYTES {
        return Err(Down::TooBig(text.len()));
    }
    send("text check", text_input(text)).await
}

fn key() -> Option<String> {
    std::env::var("OPENAI_API_KEY").ok().filter(|k| !k.trim().is_empty())
}

pub(crate) async fn own_ask() -> Option<bool> {
    if !enabled() {
        return None;
    }
    let key = key()?;
    let answer = match client() {
        Some(client) => post("text check", client, &key, text_input(OWN_WORD)).await,
        None => Err(Down::NoClient),
    };
    if let Err(why) = &answer {
        log::warn!("moderation: the api's own ask: {}", down_words(why));
    }
    works(&answer)
}

fn text_input(text: &str) -> Value {
    json!([{ "type": "text", "text": text }])
}

async fn send(what: &str, input: Value) -> Result<Flags, Down> {
    let key = key().ok_or(Down::NoKey)?;
    let client = client().ok_or(Down::NoClient)?;
    let _turn = match tokio::time::timeout(QUEUE_WAIT, ASKS.acquire()).await {
        Ok(Ok(turn)) => turn,
        _ => return Err(Down::Busy),
    };
    post(what, client, &key, input).await
}

async fn post(what: &str, client: &reqwest::Client, key: &str, input: Value) -> Result<Flags, Down> {
    let body = json!({ "model": MODEL, "input": input });
    answer_of(what, client.post(address()).bearer_auth(key.trim()).json(&body)).await
}

async fn answer_of(what: &str, req: reqwest::RequestBuilder) -> Result<Flags, Down> {
    let (status, text) = crate::timings::call_text("check", "POST", what, req).await.map_err(|e| Down::Unreachable(e.without_url().to_string()))?;
    read_answer(status, &text)
}

pub(crate) async fn ask_frames(frames: &[Vec<u8>]) -> Result<Flags, Down> {
    let lost = || Err(Down::Malformed(LOST_A_FRAME));
    let mut answers = Vec::with_capacity(frames.len());
    let mut running = tokio::task::JoinSet::new();
    for frame in frames.iter().cloned() {
        if running.len() >= ASKS_PER_UPLOAD {
            if let Some(done) = running.join_next().await {
                answers.push(done.unwrap_or_else(|_| lost()));
            }
        }
        running.spawn(async move { ask("image/jpeg", &frame).await });
    }
    while let Some(done) = running.join_next().await {
        answers.push(done.unwrap_or_else(|_| lost()));
    }
    combine(answers)
}

pub(crate) fn combine(answers: Vec<Result<Flags, Down>>) -> Result<Flags, Down> {
    let mut all = Vec::with_capacity(answers.len());
    for answer in answers {
        all.push(answer?);
    }
    let mut merged = all.pop().ok_or(Down::Malformed(NO_FRAMES))?;
    for f in all {
        merged.sexual |= f.sexual;
        merged.graphic |= f.graphic;
        merged.minors |= f.minors;
        merged.violence |= f.violence;
        merged.self_harm |= f.self_harm;
        if let (Some(into), Some(from)) = (merged.categories.as_object_mut(), f.categories.as_object()) {
            for (k, v) in from {
                let on = v.as_bool() == Some(true) || into.get(k).and_then(Value::as_bool) == Some(true);
                into.insert(k.clone(), Value::Bool(on));
            }
        }
        match (merged.scores.as_object_mut(), f.scores.as_object()) {
            (Some(into), Some(from)) => {
                for (k, v) in from {
                    let most = v.as_f64().unwrap_or(0.0).max(into.get(k).and_then(Value::as_f64).unwrap_or(0.0));
                    into.insert(k.clone(), json!(most));
                }
            }
            (None, Some(_)) => merged.scores = f.scores.clone(),
            _ => {}
        }
    }
    Ok(merged)
}

pub(crate) async fn sample(bytes: &[u8]) -> Result<Vec<Vec<u8>>, ApiError> {
    let turn = crate::finish::while_here(SAMPLING.acquire()).await.and_then(Result::ok).ok_or_else(|| ApiError::new(StatusCode::SERVICE_UNAVAILABLE, IMAGE_CHECKS_DOWN))?;
    let bytes = bytes.to_vec();
    let sampled = tokio::task::spawn_blocking(move || {
        let frames = crate::pictures::sample_animation(&bytes);
        drop(turn);
        frames
    });
    match sampled.await {
        Ok(Ok(frames)) => Ok(frames),
        Ok(Err(why)) => Err(ApiError::new(StatusCode::UNPROCESSABLE_ENTITY, why)),
        Err(e) => {
            log::warn!("frame sampling thread: {e}");
            Err(ApiError::new(StatusCode::SERVICE_UNAVAILABLE, IMAGE_CHECKS_DOWN))
        }
    }
}

pub(crate) struct Upload<'a> {
    pub(crate) kind: UploadKind,
    pub(crate) who: Option<Uuid>,
    pub(crate) ip: Option<&'a str>,
    pub(crate) mime: &'a str,
    pub(crate) key: Option<&'a str>,
    pub(crate) sha: Option<&'a str>,
}

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub(crate) struct Passed {
    pub(crate) nsfw: bool,
    pub(crate) graphic: bool,
    pub(crate) checked: bool,
    pub(crate) row: Option<Uuid>,
}

pub(crate) async fn check(s: &AppState, up: Upload<'_>, bytes: &[u8]) -> Result<Passed, ApiError> {
    if !enabled() {
        return Ok(Passed::default());
    }
    if bytes.len() > MAX_ASK_BYTES {
        return Err(ApiError::new(StatusCode::PAYLOAD_TOO_LARGE, TOO_BIG_TO_CHECK));
    }
    limit(s, &up).await?;
    let frames = if is_animated(bytes) { Some(sample(bytes).await?) } else { None };
    judge(s, up, bytes, frames).await
}

pub(crate) async fn check_frames(s: &AppState, up: Upload<'_>, bytes: &[u8], frames: Vec<Vec<u8>>) -> Result<Passed, ApiError> {
    if !enabled() {
        return Ok(Passed::default());
    }
    limit(s, &up).await?;
    judge(s, up, bytes, Some(frames)).await
}

async fn limit(s: &AppState, up: &Upload<'_>) -> Result<(), ApiError> {
    if up.kind == UploadKind::BoardCard {
        return Ok(());
    }
    let subject = match (up.who, up.ip) {
        (Some(id), _) => format!("acct:{id}"),
        (None, Some(ip)) => format!("ip:{ip}"),
        (None, None) => "anon".to_owned(),
    };
    crate::auth::limit(s, &format!("rl:moderate:{subject}"), RATE_WINDOW_SECS, RATE_PER_WINDOW, SLOW_DOWN).await
}

async fn judge(s: &AppState, up: Upload<'_>, bytes: &[u8], frames: Option<Vec<Vec<u8>>>) -> Result<Passed, ApiError> {
    let sha = up.sha.map_or_else(|| Cow::Owned(crate::media::sha256_hex(bytes)), Cow::Borrowed);
    let answer = match &frames {
        Some(frames) => ask_frames(frames).await,
        None => ask(up.mime, bytes).await,
    };
    s.outside.picture.heard(works(&answer));
    let decision = decide_for(up.kind, &answer);
    let kind = match &frames {
        Some(frames) => format!("{} ({} frames)", up.kind.word(), frames.len()),
        None => up.kind.word().to_owned(),
    };
    let from = if up.kind.sealed() { format!("({} bytes)", bytes.len()) } else { format!("{sha} from {}", up.ip.unwrap_or("?")) };
    let flags = match &answer {
        Ok(f) => f,
        Err(why) => {
            log::warn!("moderation down for {kind} {from}: {}", down_words(why));
            return Err(ApiError::new(StatusCode::SERVICE_UNAVAILABLE, IMAGE_CHECKS_DOWN));
        }
    };
    match decision {
        Decision::Unavailable => Err(ApiError::new(StatusCode::SERVICE_UNAVAILABLE, IMAGE_CHECKS_DOWN)),
        Decision::Reject { because } => {
            log::warn!("moderation rejected {kind} {from} ({}): {}", because.join(", "), flags.categories);
            record(&s.db, &up, &sha, bytes.len(), flags, "rejected").await;
            Err(refusal(up.kind, &because))
        }
        Decision::Accept { nsfw, graphic, logged } => {
            if !logged.is_empty() {
                log::warn!("moderation kept {kind} {from}, flagged {}: {}", logged.join(", "), flags.categories);
            }
            let row = record(&s.db, &up, &sha, bytes.len(), flags, "accepted").await;
            Ok(Passed { nsfw, graphic, checked: true, row })
        }
    }
}

pub(crate) async fn check_text(s: &AppState, up: Upload<'_>, text: &str) -> Result<Passed, ApiError> {
    if !enabled() {
        return Ok(Passed::default());
    }
    let sha = up.sha.unwrap_or_default();
    limit(s, &up).await?;
    let from = format!("{sha} from {}", up.ip.unwrap_or("?"));
    let answer = ask_text(text).await;
    s.outside.picture.heard(works(&answer));
    let flags = match &answer {
        Ok(f) => f,
        Err(why) => {
            log::warn!("moderation down for {} {from}: {}", up.kind.word(), down_words(why));
            return Err(ApiError::new(StatusCode::SERVICE_UNAVAILABLE, TEXT_CHECKS_DOWN));
        }
    };
    if let Decision::Reject { because } = decide_for(up.kind, &answer) {
        log::warn!("moderation rejected {} {from} ({}): {}", up.kind.word(), because.join(", "), flags.categories);
        record(&s.db, &up, sha, text.len(), flags, "rejected").await;
        return Err(ApiError::new(StatusCode::UNPROCESSABLE_ENTITY, TEXT_REJECTED));
    }
    let row = record(&s.db, &up, sha, text.len(), flags, "accepted").await;
    Ok(Passed { nsfw: flags.sexual, graphic: flags.graphic, checked: true, row })
}

fn down_words(why: &Down) -> String {
    match why {
        Down::NoKey => "OPENAI_API_KEY is not set".to_owned(),
        Down::NoClient => "no http client".to_owned(),
        Down::TooBig(len) => format!("{len} bytes, over {MAX_ASK_BYTES}"),
        Down::Busy => format!("{MAX_ASKS_AT_ONCE} checks already running for {}s", QUEUE_WAIT.as_secs()),
        Down::Unreachable(e) => format!("unreachable: {e}"),
        Down::Status(code) => format!("status {code}"),
        Down::Malformed(what) => format!("malformed answer: {what}"),
    }
}

async fn record(db: &PgPool, up: &Upload<'_>, sha: &str, len: usize, flags: &Flags, status: &str) -> Option<Uuid> {
    let key = if status == "accepted" { up.key } else { None };
    match sqlx::query_scalar(
        "INSERT INTO uploads (key, kind, uploader_id, uploader_name, uploader_ip, sha256, bytes, mime, nsfw, graphic, categories, scores, status)
         VALUES ($1, $2, $3, (SELECT name FROM users WHERE id = $3), $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING id",
    )
    .bind(key)
    .bind(up.kind.word())
    .bind(up.who)
    .bind(up.ip)
    .bind(sha)
    .bind(len as i32)
    .bind(up.mime)
    .bind(flags.sexual)
    .bind(flags.graphic)
    .bind(&flags.categories)
    .bind(&flags.scores)
    .bind(status)
    .fetch_one(db)
    .await
    {
        Ok(id) => Some(id),
        Err(e) => {
            log::warn!("uploads row for {} {sha}: {e}", up.kind.word());
            None
        }
    }
}

pub(crate) async fn set_key(db: &PgPool, row: Option<Uuid>, key: &str) {
    let Some(row) = row else { return };
    if let Err(e) = sqlx::query("UPDATE uploads SET key = $2 WHERE id = $1").bind(row).bind(key).execute(db).await {
        log::warn!("uploads row {row} key: {e}");
    }
}

pub(crate) async fn group_place(db: &PgPool, server: &str) -> Result<PlaceKind, sqlx::Error> {
    let adult: Option<bool> = sqlx::query_scalar("SELECT adult_content FROM groups WHERE name = $1").bind(server).fetch_optional(db).await?;
    Ok(PlaceKind::Group { adult: adult.unwrap_or(false) })
}

pub(crate) async fn may_post(db: &PgPool, ids: &[&str], place: PlaceKind) -> Result<Result<(), &'static str>, sqlx::Error> {
    let ids: Vec<Uuid> = ids.iter().filter_map(|id| Uuid::parse_str(id).ok()).collect();
    if ids.is_empty() {
        return Ok(Ok(()));
    }
    let (nsfw, graphic, unchecked): (Option<bool>, Option<bool>, Option<bool>) =
        sqlx::query_as("SELECT bool_or(nsfw), bool_or(graphic), bool_or(NOT moderated) FROM chat_images WHERE id = ANY($1)").bind(&ids).fetch_one(db).await?;
    let unchecked = enabled() && unchecked.unwrap_or(false);
    Ok(match refusal_at(place, nsfw.unwrap_or(false), graphic.unwrap_or(false), unchecked) {
        Some(why) => Err(why),
        None => Ok(()),
    })
}

pub(crate) fn is_animated(bytes: &[u8]) -> bool {
    if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        return gif_animated(bytes);
    }
    if bytes.len() >= 12 && bytes.starts_with(b"RIFF") && &bytes[8..12] == b"WEBP" {
        return webp_animated(bytes);
    }
    if bytes.starts_with(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]) {
        return png_animated(bytes);
    }
    false
}

fn color_table_len(packed: u8) -> usize {
    if packed & 0x80 == 0 {
        0
    } else {
        3 << ((packed & 0x07) + 1)
    }
}

fn skip_sub_blocks(b: &[u8], mut at: usize) -> Option<usize> {
    loop {
        let n = *b.get(at)? as usize;
        at += 1;
        if n == 0 {
            return Some(at);
        }
        at += n;
    }
}

fn gif_animated(b: &[u8]) -> bool {
    let Some(&packed) = b.get(10) else { return false };
    let mut at = 13 + color_table_len(packed);
    let mut frames = 0;
    loop {
        let Some(&intro) = b.get(at) else { return frames > 0 };
        match intro {
            0x3B => return false,
            0x21 => match skip_sub_blocks(b, at + 2) {
                Some(next) => at = next,
                None => return frames > 0,
            },
            0x2C => {
                frames += 1;
                if frames > 1 {
                    return true;
                }
                let Some(&packed) = b.get(at + 9) else { return true };
                match skip_sub_blocks(b, at + 10 + color_table_len(packed) + 1) {
                    Some(next) => at = next,
                    None => return true,
                }
            }
            _ => return true,
        }
    }
}

fn webp_animated(b: &[u8]) -> bool {
    let mut at = 12;
    while at + 8 <= b.len() {
        let len = u32::from_le_bytes([b[at + 4], b[at + 5], b[at + 6], b[at + 7]]) as usize;
        match &b[at..at + 4] {
            b"VP8X" if b.get(at + 8).is_some_and(|flags| flags & 0x02 != 0) => return true,
            b"ANIM" | b"ANMF" => return true,
            _ => {}
        }
        at = at.saturating_add(8).saturating_add(len).saturating_add(len & 1);
    }
    false
}

fn png_animated(b: &[u8]) -> bool {
    let mut at = 8;
    while at + 8 <= b.len() {
        let len = u32::from_be_bytes([b[at], b[at + 1], b[at + 2], b[at + 3]]) as usize;
        match &b[at + 4..at + 8] {
            b"acTL" => return true,
            b"IDAT" => return false,
            _ => {}
        }
        at = at.saturating_add(12).saturating_add(len);
    }
    false
}

pub(crate) fn base64(bytes: &[u8]) -> String {
    const ABC: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let n = (u32::from(chunk[0]) << 16) | (u32::from(*chunk.get(1).unwrap_or(&0)) << 8) | u32::from(*chunk.get(2).unwrap_or(&0));
        out.push(ABC[(n >> 18) as usize & 63] as char);
        out.push(ABC[(n >> 12) as usize & 63] as char);
        out.push(if chunk.len() > 1 { ABC[(n >> 6) as usize & 63] as char } else { '=' });
        out.push(if chunk.len() > 2 { ABC[n as usize & 63] as char } else { '=' });
    }
    out
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    pub(super) static STAND_IN: std::sync::Mutex<Option<String>> = std::sync::Mutex::new(None);

    pub(crate) async fn pretend(what: &'static str) {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let at = format!("http://{}/", listener.local_addr().unwrap());
        let app = axum::Router::new().fallback(move || async move {
            match what {
                "down" => (StatusCode::INTERNAL_SERVER_ERROR, String::new()),
                "clean" => (StatusCode::OK, answer(clean())),
                flag => (StatusCode::OK, answer(with(flag))),
            }
        });
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        *STAND_IN.lock().unwrap() = Some(at);
    }

    fn answer(categories: Value) -> String {
        json!({ "id": "modr-1", "model": MODEL, "results": [{ "flagged": true, "categories": categories, "category_scores": { "sexual": 0.5 } }] }).to_string()
    }

    fn clean() -> Value {
        json!({ "sexual": false, "sexual/minors": false, "violence": false, "violence/graphic": false, "self-harm": false, "self-harm/intent": false, "self-harm/instructions": false })
    }

    fn with(name: &str) -> Value {
        let mut c = clean();
        c[name] = Value::Bool(true);
        c
    }

    fn decided(kind: UploadKind, categories: Value) -> Decision {
        decide_for(kind, &read_answer(200, &answer(categories)))
    }

    const NO_BOARD_FILE_TAKES_THESE: [UploadKind; 3] = [UploadKind::BoardCard, UploadKind::BoardPdf, UploadKind::BoardText];

    #[test]
    fn a_board_takes_flagged_pictures_only_with_its_switch_on() {
        for (off, on) in [
            (UploadKind::BoardImage { nsfw: false }, UploadKind::BoardImage { nsfw: true }),
            (UploadKind::BoardVideo { nsfw: false }, UploadKind::BoardVideo { nsfw: true }),
        ] {
            assert_eq!(off.word(), on.word());
            assert_eq!(decided(off, with("sexual")), Decision::Reject { because: vec!["sexual"] });
            assert_eq!(decided(off, with("violence/graphic")), Decision::Reject { because: vec!["violence/graphic"] });
            assert_eq!(decided(on, with("sexual")), Decision::Accept { nsfw: true, graphic: false, logged: vec!["sexual"] });
            assert_eq!(decided(on, with("violence/graphic")), Decision::Accept { nsfw: false, graphic: true, logged: vec!["violence/graphic"] });
            for kind in [off, on] {
                assert_eq!(decided(kind, clean()), Decision::Accept { nsfw: false, graphic: false, logged: vec![] });
                assert_eq!(decide_for(kind, &Err(Down::Status(500))), Decision::Unavailable, "a check that is down refuses on both kinds of board");
            }
        }
        for kind in NO_BOARD_FILE_TAKES_THESE {
            assert_eq!(decided(kind, with("sexual")), Decision::Reject { because: vec!["sexual"] }, "{kind:?}");
            assert_eq!(decided(kind, with("violence/graphic")), Decision::Reject { because: vec!["violence/graphic"] }, "{kind:?}");
        }
    }

    #[test]
    fn no_board_ever_takes_minors() {
        let mut both = with(MINORS);
        both["sexual"] = Value::Bool(true);
        let boards = [false, true].into_iter().flat_map(|nsfw| [UploadKind::BoardImage { nsfw }, UploadKind::BoardVideo { nsfw }]).chain(NO_BOARD_FILE_TAKES_THESE);
        for kind in boards {
            for categories in [with(MINORS), both.clone()] {
                assert_eq!(decided(kind, categories), Decision::Reject { because: vec![MINORS] }, "{kind:?}");
            }
            let frames = combine(vec![frame(clean()), frame(with(MINORS)), frame(with("sexual"))]);
            assert_eq!(decide_for(kind, &frames), Decision::Reject { because: vec![MINORS] }, "one frame is enough, {kind:?}");
        }
    }

    #[test]
    fn a_refusal_names_the_board_only_when_its_switch_is_the_reason() {
        for kind in [UploadKind::BoardImage { nsfw: false }, UploadKind::BoardVideo { nsfw: false }] {
            assert_eq!(refusal(kind, &["sexual"]).message(), NO_NSFW);
            assert_eq!(refusal(kind, &["violence/graphic"]).message(), NO_NSFW);
            assert_eq!(refusal(kind, &[MINORS]).message(), REJECTED);
        }
        assert_eq!(refusal(UploadKind::BoardImage { nsfw: true }, &[MINORS]).message(), REJECTED);
        assert_eq!(refusal(UploadKind::Avatar, &["sexual"]).message(), REJECTED);
    }

    #[test]
    fn sexual_is_rejected_on_a_public_kind() {
        assert_eq!(decided(UploadKind::Avatar, with("sexual")), Decision::Reject { because: vec!["sexual"] });
    }

    #[test]
    fn clean_is_accepted() {
        assert_eq!(decided(UploadKind::Avatar, clean()), Decision::Accept { nsfw: false, graphic: false, logged: vec![] });
    }

    #[test]
    fn violence_alone_is_accepted_and_logged() {
        assert_eq!(decided(UploadKind::Emote, with("violence")), Decision::Accept { nsfw: false, graphic: false, logged: vec!["violence"] });
        assert_eq!(decided(UploadKind::GroupIcon, with("self-harm/intent")), Decision::Accept { nsfw: false, graphic: false, logged: vec!["self-harm"] });
    }

    #[test]
    fn graphic_violence_is_rejected_on_public_kinds_and_logged_on_chat() {
        assert_eq!(decided(UploadKind::GroupBanner, with("violence/graphic")), Decision::Reject { because: vec!["violence/graphic"] });
        assert_eq!(decided(UploadKind::ChatImage, with("violence/graphic")), Decision::Accept { nsfw: false, graphic: true, logged: vec!["violence/graphic"] });
    }

    #[test]
    fn errors_and_garbage_are_unavailable() {
        for status in [429, 500, 502, 503, 401, 400, 302] {
            assert_eq!(read_answer(status, &answer(clean())), Err(Down::Status(status)), "{status}");
            assert_eq!(decide(PUBLIC, &read_answer(status, &answer(clean()))), Decision::Unavailable);
        }
        assert_eq!(read_answer(200, "{ nope"), Err(Down::Malformed("not json")));
        assert_eq!(read_answer(200, r#"{"results":[]}"#), Err(Down::Malformed("no results")));
        assert_eq!(read_answer(200, r#"{"results":[{"categories":{"violence":true}}]}"#), Err(Down::Malformed("no sexual")));
        assert_eq!(read_answer(200, r#"{"results":[{"categories":{"sexual":"yes"}}]}"#), Err(Down::Malformed("no sexual")));
        assert_eq!(decide(PUBLIC, &Err(Down::NoKey)), Decision::Unavailable);
        assert_eq!(decide(CHAT, &Err(Down::Unreachable("timed out".into()))), Decision::Unavailable);
    }

    #[test]
    fn only_a_fault_of_the_check_counts_as_one() {
        for fault in [Down::NoKey, Down::NoClient, Down::Unreachable("connect".into()), Down::Status(401), Down::Status(404), Down::Status(429), Down::Status(500), Down::Malformed("not json")] {
            assert_eq!(works(&Err(fault.clone())), Some(false), "{fault:?}");
        }
        for unclear in [Down::TooBig(1), Down::Busy, Down::Status(400), Down::Status(413), Down::Status(415), Down::Status(422)] {
            assert_eq!(works(&Err(unclear.clone())), None, "{unclear:?}");
        }
        assert_eq!(works(&combine(vec![])), None, "a clip without a frame");
        assert_eq!(works(&read_answer(200, &answer(with("sexual")))), Some(true), "a refused picture");
    }

    #[test]
    fn scores_are_kept_as_sent() {
        let f = read_answer(200, &answer(with("sexual"))).unwrap();
        assert_eq!(f.scores, json!({ "sexual": 0.5 }));
        assert!(f.sexual);
    }

    #[test]
    fn disabled_unless_said_so() {
        for v in ["true", "1", " ON ", "yes"] {
            assert!(flag_on(v), "{v}");
        }
        for v in ["", "false", "0", "off", "nope"] {
            assert!(!flag_on(v), "{v}");
        }
    }

    #[test]
    fn every_public_kind_blocks_both() {
        use UploadKind::*;
        for kind in [Avatar, AboutFile, GroupIcon, GroupBanner, Emote, BoardImage { nsfw: false }, BoardCard, BoardVideo { nsfw: false }, BoardPdf, BoardText, NewsImage] {
            assert_eq!(policy(kind), Policy { block_sexual: true, block_graphic: true }, "{kind:?}");
        }
    }

    #[test]
    fn chat_uploads_keep_sexual_with_nsfw_until_the_place_decides() {
        for kind in [UploadKind::ChatImage, UploadKind::VideoPoster] {
            assert_eq!(decided(kind, with("sexual")), Decision::Accept { nsfw: true, graphic: false, logged: vec!["sexual"] }, "{kind:?}");
        }
    }

    fn sealed_decided(categories: Value) -> Decision {
        decide_for(UploadKind::ShieldImage, &read_answer(200, &answer(categories)))
    }

    #[test]
    fn sealed_media_refuses_only_sexual_minors() {
        let mut minors = clean();
        minors["sexual"] = json!(true);
        minors["sexual/minors"] = json!(true);
        assert_eq!(sealed_decided(minors), Decision::Reject { because: vec!["sexual/minors"] });
        assert_eq!(sealed_decided(with("sexual")), Decision::Accept { nsfw: true, graphic: false, logged: vec!["sexual"] });
        let mut gore = with("violence/graphic");
        gore["violence"] = json!(true);
        assert_eq!(sealed_decided(gore), Decision::Accept { nsfw: false, graphic: true, logged: vec!["violence", "violence/graphic"] });
        assert_eq!(sealed_decided(clean()), Decision::Accept { nsfw: false, graphic: false, logged: vec![] });
        assert_eq!(decide_for(UploadKind::ShieldPoster, &Err(Down::Busy)), Decision::Unavailable);
    }

    #[test]
    fn sealed_policy_refuses_minors_and_known_bad_hashes_only() {
        assert_eq!(sealed_refusal(true, false), Some(REJECTED));
        assert_eq!(sealed_refusal(false, true), Some(REJECTED));
        assert_eq!(sealed_refusal(false, false), None);
        for kind in [UploadKind::ShieldImage, UploadKind::ShieldPoster, UploadKind::ShieldPreview] {
            assert!(kind.sealed());
            assert!(kind.word().starts_with("shield_"));
        }
        assert_eq!(UploadKind::ShieldPoster.word(), "shield_video");
        assert!(!UploadKind::ChatImage.sealed());
    }

    fn decided_at(place: PlaceKind, categories: Value) -> Decision {
        decide(place_policy(place), &read_answer(200, &answer(categories)))
    }

    #[test]
    fn a_group_without_adult_content_blocks_sexual_like_a_public_kind() {
        let group = PlaceKind::Group { adult: false };
        assert_eq!(decided_at(group, with("sexual")), Decision::Reject { because: vec!["sexual"] });
        assert_eq!(refusal_at(group, true, false, false), Some(REJECTED));
        assert_eq!(refusal_at(group, false, false, true), Some(UNCHECKED));
        assert_eq!(refusal_at(group, false, false, false), None);
    }

    #[test]
    fn a_group_with_adult_content_takes_sexual_marked_nsfw() {
        let group = PlaceKind::Group { adult: true };
        assert_eq!(decided_at(group, with("sexual")), Decision::Accept { nsfw: true, graphic: false, logged: vec!["sexual"] });
        assert_eq!(refusal_at(group, true, false, false), None);
        assert_eq!(refusal_at(group, false, false, true), None);
    }

    #[test]
    fn a_dm_takes_sexual_marked_nsfw() {
        assert_eq!(decided_at(PlaceKind::Dm, with("sexual")), Decision::Accept { nsfw: true, graphic: false, logged: vec!["sexual"] });
        assert_eq!(refusal_at(PlaceKind::Dm, true, true, false), None);
        assert_eq!(refusal_at(PlaceKind::Dm, false, false, true), None);
    }

    #[test]
    fn graphic_is_only_logged_in_groups_and_dms() {
        for place in [PlaceKind::Dm, PlaceKind::Group { adult: false }, PlaceKind::Group { adult: true }] {
            assert_eq!(refusal_at(place, false, true, false), None, "{place:?}");
            assert_eq!(decided_at(place, with("violence/graphic")), Decision::Accept { nsfw: false, graphic: true, logged: vec!["violence/graphic"] }, "{place:?}");
        }
    }

    #[test]
    fn a_roster_is_public_only_on_a_public_group_without_adult_content() {
        assert!(roster_public(true, false));
        assert!(!roster_public(true, true));
        assert!(!roster_public(false, false));
        assert!(!roster_public(false, true));
    }

    #[test]
    fn a_closed_group_is_seen_by_its_members_and_site_admins_only() {
        assert!(sees_group(true, false, false, false));
        for (public, adult) in [(true, true), (false, false), (false, true)] {
            assert!(!sees_group(public, adult, false, false), "{public} {adult}");
            assert!(sees_group(public, adult, true, false), "{public} {adult}");
            assert!(sees_group(public, adult, false, true), "{public} {adult}");
        }
    }

    #[test]
    fn site_admins_turn_adult_content_off_and_lock_it() {
        assert_eq!(adult_change(false, false, true, false), Ok(true));
        assert_eq!(adult_change(false, false, true, true), Ok(true));
        assert_eq!(adult_change(true, false, true, false), Err(ADMIN_ONLY_OFF));
        assert_eq!(adult_change(true, false, true, true), Err(ADMIN_ONLY_OFF));
    }

    #[test]
    fn owners_change_adult_content_until_an_admin_locks_it() {
        assert_eq!(adult_change(true, true, false, false), Ok(false));
        assert_eq!(adult_change(false, true, false, false), Ok(false));
        assert_eq!(adult_change(true, true, false, true), Err(ADULT_LOCKED));
        assert_eq!(adult_change(false, true, false, true), Ok(false));
        assert_eq!(adult_change(false, true, true, false), Ok(true), "an owner who is a site admin still locks it off");
        assert_eq!(adult_change(true, true, true, false), Ok(false));
        assert_eq!(adult_change(true, true, true, true), Err(ADULT_LOCKED));
    }

    #[test]
    fn anyone_else_changes_nothing() {
        for want in [true, false] {
            for locked in [true, false] {
                assert_eq!(adult_change(want, false, false, locked), Err(ONLY_OWNER));
            }
        }
    }

    #[test]
    fn nsfw_in_a_group_whose_adult_content_went_off_is_hidden() {
        assert!(hidden(true, true, false, false));
        assert!(!hidden(true, true, true, false));
        assert!(!hidden(true, true, false, true), "the uploader and site admins still see it");
        assert!(!hidden(true, false, false, false), "a dm's picture is only blurred");
        assert!(!hidden(false, true, false, false), "graphic alone is only blurred");
    }

    fn gif(frames: &[&[u8]], global_table: bool) -> Vec<u8> {
        let mut b = b"GIF89a".to_vec();
        b.extend_from_slice(&[1, 0, 1, 0, if global_table { 0x80 } else { 0 }, 0, 0]);
        if global_table {
            b.extend_from_slice(&[0x2C; 6]);
        }
        b.extend_from_slice(&[0x21, 0xFF, 11]);
        b.extend_from_slice(b"NETSCAPE2.0");
        b.extend_from_slice(&[3, 1, 0, 0, 0]);
        for data in frames {
            b.extend_from_slice(&[0x21, 0xF9, 4, 0, 10, 0, 0, 0]);
            b.extend_from_slice(&[0x2C, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2]);
            b.push(data.len() as u8);
            b.extend_from_slice(data);
            b.push(0);
        }
        b.push(0x3B);
        b
    }

    fn riff(chunks: &[(&[u8; 4], &[u8])]) -> Vec<u8> {
        let mut body = b"WEBP".to_vec();
        for (id, data) in chunks {
            body.extend_from_slice(*id);
            body.extend_from_slice(&(data.len() as u32).to_le_bytes());
            body.extend_from_slice(data);
            if data.len() % 2 == 1 {
                body.push(0);
            }
        }
        let mut b = b"RIFF".to_vec();
        b.extend_from_slice(&(body.len() as u32).to_le_bytes());
        b.extend_from_slice(&body);
        b
    }

    fn png(chunks: &[&[u8; 4]]) -> Vec<u8> {
        let mut b = vec![0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A];
        for id in chunks {
            let data: &[u8] = if *id == b"IHDR" { &[0; 13] } else if *id == b"acTL" { &[0, 0, 0, 2, 0, 0, 0, 0] } else { &[1, 2, 3] };
            b.extend_from_slice(&(data.len() as u32).to_be_bytes());
            b.extend_from_slice(*id);
            b.extend_from_slice(data);
            b.extend_from_slice(&[0; 4]);
        }
        b
    }

    #[test]
    fn gif_frames_are_counted_by_block() {
        assert!(!is_animated(&gif(&[&[0x4C, 0x01]], false)));
        assert!(!is_animated(&gif(&[&[0x2C, 0x2C, 0x2C]], true)), "0x2c inside a frame's data or a color table is not a frame");
        assert!(is_animated(&gif(&[&[0x4C, 0x01], &[0x4C, 0x01]], false)));
        assert!(is_animated(&gif(&[&[0x4C], &[0x4C], &[0x4C]], true)));
        let mut cut = gif(&[&[0x4C, 0x01]], false);
        cut.pop();
        assert!(is_animated(&cut), "no trailer after the first frame fails closed");
    }

    #[test]
    fn gif_only_ends_clean_on_a_trailer() {
        let one = gif(&[&[0x4C, 0x01]], false);
        let mut stray = one.clone();
        stray.insert(stray.len() - 1, 0x00);
        assert!(is_animated(&stray));
        let two = gif(&[&[0x4C, 0x01], &[0x4C, 0x01]], false);
        let second = two.windows(3).rposition(|w| w == [0x21, 0xF9, 4]).unwrap();
        let mut between = two.clone();
        between.insert(second, 0x00);
        assert!(is_animated(&between));
        let mut junk = one.clone();
        junk.insert(junk.len() - 1, 0x99);
        assert!(is_animated(&junk));
        let mut short = one.clone();
        short.truncate(short.len() - 3);
        assert!(is_animated(&short));
        assert!(!is_animated(&one));
    }

    #[test]
    fn a_gif_cut_before_any_frame_is_not_animated() {
        let mut head = b"GIF89a".to_vec();
        head.extend_from_slice(&[1, 0, 1, 0, 0, 0, 0]);
        assert!(!is_animated(&head));
        head.extend_from_slice(&[0x21, 0xFF, 11]);
        assert!(!is_animated(&head));
    }

    #[test]
    fn webp_animation_is_the_vp8x_flag_or_an_anim_chunk() {
        assert!(!is_animated(&riff(&[(b"VP8 ", &[0; 11])])));
        assert!(!is_animated(&riff(&[(b"VP8X", &[0x10, 0, 0, 0, 0, 0, 0, 0, 0, 0]), (b"VP8L", &[0; 5])])));
        assert!(is_animated(&riff(&[(b"VP8X", &[0x02, 0, 0, 0, 0, 0, 0, 0, 0, 0])])));
        assert!(is_animated(&riff(&[(b"VP8X", &[0; 10]), (b"ANIM", &[0; 6])])));
        assert!(is_animated(&riff(&[(b"VP8X", &[0; 10]), (b"ICCP", &[0; 3]), (b"ANMF", &[0; 16])])));
    }

    #[test]
    fn png_is_animated_only_with_actl_before_idat() {
        assert!(!is_animated(&png(&[b"IHDR", b"IDAT", b"IEND"])));
        assert!(is_animated(&png(&[b"IHDR", b"acTL", b"IDAT", b"IEND"])));
        assert!(!is_animated(&png(&[b"IHDR", b"IDAT", b"acTL", b"IEND"])));
    }

    #[test]
    fn other_bytes_are_not_animated() {
        assert!(!is_animated(&[]));
        assert!(!is_animated(&[0xFF, 0xD8, 0xFF, 0xE0, 0, 0x10]));
        assert!(!is_animated(b"GIF89a"));
        assert!(!is_animated(b"RIFF\0\0\0\0WEBP"));
        assert!(!is_animated(b"not a picture at all"));
    }

    fn frame(categories: Value) -> Result<Flags, Down> {
        read_answer(200, &answer(categories))
    }

    #[test]
    fn one_flagged_frame_flags_the_whole_upload() {
        let merged = combine(vec![frame(clean()), frame(with("sexual")), frame(clean())]);
        assert_eq!(decide_for(UploadKind::BoardImage { nsfw: false }, &merged), Decision::Reject { because: vec!["sexual"] });
        assert_eq!(decide(policy(UploadKind::ChatImage), &merged), Decision::Accept { nsfw: true, graphic: false, logged: vec!["sexual"] });
        let graphic = combine(vec![frame(with("violence/graphic")), frame(clean())]);
        assert_eq!(decide(policy(UploadKind::AboutFile), &graphic), Decision::Reject { because: vec!["violence/graphic"] });
        let merged = merged.unwrap();
        assert_eq!(merged.categories["sexual"], Value::Bool(true));
        assert_eq!(merged.categories["violence"], Value::Bool(false));
    }

    #[test]
    fn clean_frames_pass_and_scores_keep_the_worst() {
        let mut a = frame(clean()).unwrap();
        a.scores = json!({ "sexual": 0.1, "violence": 0.7 });
        let mut b = frame(clean()).unwrap();
        b.scores = json!({ "sexual": 0.4, "violence": 0.2 });
        let merged = combine(vec![Ok(a), Ok(b)]);
        assert_eq!(decide(policy(UploadKind::Avatar), &merged), Decision::Accept { nsfw: false, graphic: false, logged: vec![] });
        assert_eq!(merged.unwrap().scores, json!({ "sexual": 0.4, "violence": 0.7 }));
    }

    #[test]
    fn any_frame_that_could_not_be_checked_fails_closed() {
        for down in [Down::NoKey, Down::Busy, Down::Unreachable("timed out".into()), Down::Status(500)] {
            let answers = vec![frame(clean()), Err(down.clone()), frame(clean())];
            assert_eq!(combine(answers.clone()), Err(down), "{answers:?}");
            assert_eq!(decide(policy(UploadKind::ChatImage), &combine(answers)), Decision::Unavailable);
        }
        assert_eq!(combine(vec![]), Err(Down::Malformed("no frames")));
    }

    #[tokio::test]
    async fn frames_without_a_key_are_refused_before_any_request() {
        if std::env::var("OPENAI_API_KEY").is_ok_and(|k| !k.trim().is_empty()) {
            return;
        }
        assert_eq!(ask_frames(&[vec![0xFF, 0xD8, 0xFF], vec![0xFF, 0xD8, 0xFF]]).await, Err(Down::NoKey));
        assert_eq!(ask_frames(&[]).await, Err(Down::Malformed("no frames")));
    }

    #[tokio::test]
    async fn animations_are_looked_through_two_at_a_time() {
        let gif = crate::pictures::tests::gif(&[[255, 0, 0], [0, 255, 0]], 16, 16);
        let both = SAMPLING.acquire_many(2).await.unwrap();
        let mut look = tokio::spawn(async move { sample(&gif).await });
        assert!(tokio::time::timeout(Duration::from_millis(700), &mut look).await.is_err());
        drop(both);
        assert_eq!(look.await.unwrap().unwrap().len(), 2);
    }

    #[tokio::test]
    async fn a_broken_animation_is_refused_not_waved_through() {
        let mut cut = crate::pictures::tests::gif(&[[1, 2, 3], [200, 100, 0], [9, 9, 9]], 20, 20);
        cut.truncate(cut.len() - 30);
        assert!(is_animated(&cut));
        let err = sample(&cut).await.unwrap_err();
        assert_eq!(err.0, StatusCode::UNPROCESSABLE_ENTITY);
    }

    #[test]
    fn base64_is_rfc4648() {
        assert_eq!(base64(b""), "");
        assert_eq!(base64(b"f"), "Zg==");
        assert_eq!(base64(b"fo"), "Zm8=");
        assert_eq!(base64(b"foo"), "Zm9v");
        assert_eq!(base64(b"foobar"), "Zm9vYmFy");
        assert_eq!(base64(&[0xfb, 0xff]), "+/8=");
    }

    #[tokio::test]
    async fn every_picture_check_reaches_the_calls_table_failures_and_timeouts_too() {
        use crate::timings::testing::{faults, line, stand_in};
        let name = "picture check test";
        let quick = Duration::ZERO;
        let http = reqwest::Client::new();
        let ask = |url: String| answer_of(name, http.post(url).timeout(Duration::from_millis(400)).bearer_auth("sk-test-key").json(&json!({ "input": "private-words" })));

        assert_eq!(ask(stand_in(Duration::from_millis(100), "HTTP/1.1 200 OK\r\ncontent-length: 2\r\n\r\n{}").await).await, Err(Down::Malformed("no results")));
        let row = line("check", name);
        assert_eq!((row.method.as_str(), row.n, row.err), ("POST", 1, 0));
        assert!(row.sum_us >= 90_000, "{}us", row.sum_us);

        assert_eq!(ask(stand_in(quick, "HTTP/1.1 429 Too Many Requests\r\ncontent-length: 0\r\n\r\n").await).await, Err(Down::Status(429)));
        assert_eq!(ask(stand_in(quick, "HTTP/1.1 500 Internal Server Error\r\ncontent-length: 0\r\n\r\n").await).await, Err(Down::Status(500)));
        assert!(matches!(ask(stand_in(Duration::from_secs(5), "").await).await, Err(Down::Unreachable(_))));
        assert!(matches!(ask(stand_in(quick, "HTTP/1.1 200 OK\r\ncontent-length: 50\r\n\r\n{").await).await, Err(Down::Unreachable(_))));
        assert!(matches!(ask("http://127.0.0.1:1/".into()).await, Err(Down::Unreachable(_))));
        let row = line("check", name);
        assert_eq!((row.n, row.e4, row.e5, row.err), (6, 1, 1, 4));
        let faults = faults("check", name);
        let mut codes: Vec<&str> = faults.iter().map(|f| f.code.as_str()).collect();
        codes.sort_unstable();
        assert_eq!(codes, ["429", "500", "connect", "timeout", "timeout"]);
        assert!(faults.iter().filter(|f| f.code == "timeout").all(|f| f.ms >= 350.0), "a reply that stalls halfway counts its whole wait");
        let kept = format!("{faults:?}");
        assert!(!kept.contains("sk-test-key") && !kept.contains("private-words") && !kept.contains("127.0.0.1"), "{kept}");
    }

    #[tokio::test]
    #[ignore]
    async fn health_names_a_picture_check_that_fails_and_stays_ok() {
        use axum::extract::Request;
        use std::sync::atomic::{AtomicU16, Ordering::SeqCst};
        use std::sync::Arc;

        if std::env::var_os("OUTSIDE_FRESH_PROCESS").is_none() {
            let name = "moderate::tests::health_names_a_picture_check_that_fails_and_stays_ok";
            let run = std::process::Command::new(std::env::current_exe().unwrap())
                .args(["--exact", name, "--ignored", "--nocapture"])
                .envs([("OUTSIDE_FRESH_PROCESS", "1"), ("MODERATION_ENABLED", "true"), ("OPENAI_API_KEY", "private-key"), ("BOARD_ANON_KEY", "board-test-key-0123456789"), ("BOARD_POSTER_KEY", "board-test-key-0123456789")])
                .output()
                .unwrap();
            let said = format!("{}{}", String::from_utf8_lossy(&run.stdout), String::from_utf8_lossy(&run.stderr));
            assert!(run.status.success() && said.contains("1 passed"), "{said}");
            return;
        }

        async fn serve(app: axum::Router) -> String {
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            let at = listener.local_addr().unwrap();
            tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
            format!("http://{at}")
        }
        let status = Arc::new(AtomicU16::new(200));
        let flagged = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let (says, flags) = (status.clone(), flagged.clone());
        let openai = serve(axum::Router::new().fallback(move || {
            let sexual = flags.load(SeqCst);
            let body = answer(json!({ "sexual": sexual, "violence": false }));
            let status = StatusCode::from_u16(says.load(SeqCst)).unwrap();
            async move { (status, body) }
        }))
        .await;
        let closed = {
            let gone = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
            format!("http://{}/", gone.local_addr().unwrap())
        };
        let at = |url: &str| *STAND_IN.lock().unwrap() = Some(url.to_owned());

        let mut s = crate::test_state(crate::auth::tests::test_db().await, crate::shield::Config::from_vars(|_| None)).await;
        s.s3.endpoint = serve(axum::Router::new().fallback(|_: Request| async { StatusCode::OK })).await;
        let site = serve(crate::router(s)).await;
        let http = reqwest::Client::builder().timeout(Duration::from_secs(20)).build().unwrap();
        let ip = format!("2001:db8:{:x}:{:x}::1", rand::random::<u16>(), rand::random::<u16>());
        let upload = || async {
            let side = 40 + u32::from(rand::random::<u8>());
            let mut png = Vec::new();
            image::DynamicImage::ImageRgb8(image::RgbImage::from_fn(side, 40, |_, _| image::Rgb(rand::random()))).write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png).unwrap();
            let res = http.post(format!("{site}/api/board-images")).header("x-forwarded-for", &ip).body(png).send().await.unwrap();
            (res.status().as_u16(), res.text().await.unwrap())
        };
        let health = || async {
            let res = http.get(format!("{site}/api/health")).send().await.unwrap();
            assert_eq!(res.status(), 200);
            let body = res.text().await.unwrap();
            for private in ["private-key", ip.as_str(), closed.trim_start_matches("http://").trim_end_matches('/'), "openai"] {
                assert!(!body.contains(private), "{private} is in {body}");
            }
            let v: Value = serde_json::from_str(&body).unwrap();
            assert_eq!(v["ok"], json!(true), "{v}");
            v["outside_checks"]["picture"].clone()
        };

        assert_eq!(health().await["working"], Value::Null, "nobody asked yet");
        at(&closed);
        let (code, said) = upload().await;
        assert_eq!(code, 503, "{said}");
        assert!(said.contains(IMAGE_CHECKS_DOWN), "{said}");
        let one = health().await;
        assert_eq!((&one["working"], &one["failed_in_a_row"]), (&json!(false), &json!(1)), "{one}");
        assert!(one["last_failed_at"].is_string(), "{one}");
        assert_eq!(health().await, one, "asking for health asks nobody else");

        at(&openai);
        status.store(500, SeqCst);
        assert_eq!(upload().await.0, 503);
        let two = health().await;
        assert_eq!(two["failed_in_a_row"], json!(2), "{two}");
        status.store(400, SeqCst);
        assert_eq!(upload().await.0, 503);
        assert_eq!(health().await, two, "one picture the check cannot read is not the check's fault");

        status.store(200, SeqCst);
        let (code, said) = upload().await;
        assert_eq!(code, 201, "{said}");
        let clear = health().await;
        assert_eq!((&clear["working"], &clear["failed_in_a_row"]), (&json!(true), &json!(0)), "{clear}");
        assert_eq!(clear["last_failed_at"], two["last_failed_at"], "when it last failed stays readable");

        flagged.store(true, SeqCst);
        assert_eq!(upload().await.0, 422);
        assert_eq!(health().await, clear, "a refused picture is an answer");
    }

    #[tokio::test]
    #[ignore]
    async fn with_nobody_asking_health_says_what_the_api_s_own_asks_came_to() {
        if std::env::var_os("OUTSIDE_FRESH_PROCESS").is_none() {
            let name = "moderate::tests::with_nobody_asking_health_says_what_the_api_s_own_asks_came_to";
            let run = std::process::Command::new(std::env::current_exe().unwrap())
                .args(["--exact", name, "--ignored", "--nocapture"])
                .envs([("OUTSIDE_FRESH_PROCESS", "1"), ("MODERATION_ENABLED", "true"), ("OPENAI_API_KEY", "private-key"), ("BOARD_ANON_KEY", "board-test-key-0123456789"), ("BOARD_POSTER_KEY", "board-test-key-0123456789")])
                .output()
                .unwrap();
            let said = format!("{}{}", String::from_utf8_lossy(&run.stdout), String::from_utf8_lossy(&run.stderr));
            assert!(run.status.success() && said.contains("1 passed"), "{said}");
            return;
        }

        async fn serve(app: axum::Router) -> String {
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            let at = listener.local_addr().unwrap();
            tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
            format!("http://{at}")
        }
        let asked = std::sync::Arc::new(std::sync::Mutex::new(vec![]));
        let heard = asked.clone();
        let openai = serve(axum::Router::new().fallback(move |body: axum::Json<Value>| {
            heard.lock().unwrap().push(body.0["input"].clone());
            async { answer(clean()) }
        }))
        .await;
        let cloudflare = serve(axum::Router::new().fallback(|| async { axum::Json(json!({ "success": false, "error-codes": ["invalid-input-response"] })) })).await;
        let closed = "http://127.0.0.1:1/";
        let mut s = crate::test_state(crate::auth::tests::test_db().await, crate::shield::Config::from_vars(|_| None)).await;
        s.s3.endpoint = serve(axum::Router::new().fallback(|| async { StatusCode::OK })).await;
        let site = serve(crate::router(s.clone())).await;
        let health = || async {
            let res = reqwest::get(format!("{site}/api/health")).await.unwrap();
            assert_eq!(res.status(), 200);
            let v: Value = res.json().await.unwrap();
            assert_eq!(v["ok"], json!(true), "{v}");
            let of = |check: &str| (v["outside_checks"][check]["working"].clone(), v["outside_checks"][check]["failed_in_a_row"].clone());
            (of("picture"), of("human"))
        };
        let own_round = |human: &str| {
            let (s, config) = (s.clone(), crate::turnstile::Config::asking(human, "private-secret"));
            async move { crate::outside::ask_both(&s.outside, own_ask(), crate::turnstile::own_ask(&s.http, &config)).await }
        };
        let both = |working: Value, failed: u32| ((working.clone(), json!(failed)), (working, json!(failed)));

        assert_eq!(health().await, both(Value::Null, 0));
        *STAND_IN.lock().unwrap() = Some(closed.to_owned());
        own_round(closed).await;
        assert_eq!(health().await, both(json!(false), 1), "nobody asked but the api itself");
        own_round(closed).await;
        assert_eq!(health().await, both(json!(false), 2));
        let turns: Vec<_> = (0..MAX_ASKS_AT_ONCE).map(|_| ASKS.try_acquire().unwrap()).collect();
        *STAND_IN.lock().unwrap() = Some(openai);
        own_round(&cloudflare).await;
        drop(turns);
        assert_eq!(health().await, both(json!(true), 0), "both are back, and it took no visitor's turn");
        assert_eq!(*asked.lock().unwrap(), [text_input(OWN_WORD)]);
    }
}
