use std::collections::{BTreeMap, BinaryHeap, HashMap, HashSet};
use std::io::Read;
use std::time::{Duration, Instant};

use chrono::{DateTime, TimeDelta, Utc};
use serde_json::{json, Value};
use sha1::{Digest, Sha1};

const REFS_TIMEOUT: Duration = Duration::from_secs(8);
const FETCH_TIMEOUT: Duration = Duration::from_secs(15);
const BODY_MAX: usize = 48 << 20;
const OBJECT_MAX: usize = 16 << 20;
const UNPACKED_MAX: usize = 128 << 20;
const FOLDERS_MAX: usize = 64;
const HISTORY_DEPTH: usize = 1000;
const MAIN: &str = "refs/heads/main";
const TAGS: &str = "refs/tags/v";
const KEEP_COMPARES: usize = 64;
const KEEP_FILES: usize = 64;
const ERROR_FOR: Duration = Duration::from_secs(60);
const WAIT_DEFAULT: TimeDelta = TimeDelta::seconds(60);
const WAIT_MAX: TimeDelta = TimeDelta::minutes(61);
pub(crate) const LIMIT: &str = "github limit until";

#[derive(Clone, Debug, PartialEq, Eq)]
struct Commit {
    tree: String,
    parents: Vec<String>,
    at: i64,
    subject: String,
    under: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Kind {
    Commit,
    Tree,
    Blob,
    Tag,
}

impl Kind {
    fn name(self) -> &'static str {
        match self {
            Kind::Commit => "commit",
            Kind::Tree => "tree",
            Kind::Blob => "blob",
            Kind::Tag => "tag",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Merge {
    pub(crate) sha: String,
    pub(crate) pr: Option<u32>,
    pub(crate) title: String,
    pub(crate) at: i64,
    pub(crate) version: Option<String>,
}

type Objects = HashMap<String, (Kind, Vec<u8>)>;

#[derive(Clone, Debug, PartialEq, Eq)]
struct Entry {
    dir: bool,
    mode: String,
    sha: String,
}

struct Compared {
    key: [String; 4],
    at: Instant,
    got: Result<Value, String>,
}

pub(crate) struct Repo {
    tags: HashMap<String, String>,
    head: String,
    commits: HashMap<String, Commit>,
    compared: Vec<Compared>,
    files: HashMap<String, String>,
    read_at: Option<DateTime<Utc>>,
    unread: HashMap<String, (Instant, String)>,
    git_waits: Option<DateTime<Utc>>,
    api_waits: Option<DateTime<Utc>>,
    pub(crate) failed: Option<Instant>,
    pub(crate) error_for: Duration,
}

impl Default for Repo {
    fn default() -> Repo {
        Repo {
            tags: HashMap::new(),
            head: String::new(),
            commits: HashMap::new(),
            compared: vec![],
            files: HashMap::new(),
            read_at: None,
            unread: HashMap::new(),
            git_waits: None,
            api_waits: None,
            failed: None,
            error_for: ERROR_FOR,
        }
    }
}

pub(crate) fn wait_until(status: u16, headers: &reqwest::header::HeaderMap, now: DateTime<Utc>) -> Option<DateTime<Utc>> {
    if status != 403 && status != 429 {
        return None;
    }
    let number = |name: &str| headers.get(name).and_then(|v| v.to_str().ok()).and_then(|v| v.trim().parse::<i64>().ok());
    let asked = number("retry-after").and_then(TimeDelta::try_seconds).and_then(|d| now.checked_add_signed(d));
    let reset = (number("x-ratelimit-remaining") == Some(0)).then(|| number("x-ratelimit-reset").and_then(|s| DateTime::from_timestamp(s, 0))).flatten();
    let until = match (asked.max(reset), status) {
        (Some(t), _) => t,
        (None, 429) => now + WAIT_DEFAULT,
        (None, _) if number("x-ratelimit-remaining") == Some(0) => now + WAIT_DEFAULT,
        _ => return None,
    };
    Some(until.clamp(now + TimeDelta::seconds(1), now + WAIT_MAX))
}

fn limit(until: DateTime<Utc>) -> String {
    format!("{LIMIT} {}", (until + TimeDelta::seconds(59)).format("%H:%MZ"))
}

fn waiting(until: &Option<DateTime<Utc>>) -> Option<String> {
    until.filter(|t| *t > Utc::now()).map(limit)
}

pub(crate) fn pkt_line(line: &str) -> String {
    format!("{:04x}{line}\n", line.len() + 5)
}

fn sha_ok(s: &str) -> bool {
    s.len() == 40 && s.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

#[derive(Debug, PartialEq, Eq)]
enum Pkt<'a> {
    Flush,
    Delim,
    Data(&'a [u8]),
}

fn packets(mut body: &[u8]) -> Result<Vec<Pkt<'_>>, String> {
    let mut out = vec![];
    while !body.is_empty() {
        let len = body.get(..4).and_then(|l| std::str::from_utf8(l).ok()).and_then(|l| usize::from_str_radix(l, 16).ok()).ok_or("bad git answer")?;
        match len {
            0 => out.push(Pkt::Flush),
            1 => out.push(Pkt::Delim),
            2 | 3 => return Err("bad git answer".into()),
            _ => {
                let data = body.get(4..len).ok_or("cut off git answer")?;
                if let Some(why) = data.strip_prefix(b"ERR ") {
                    return Err(format!("git: {}", crate::release::clean(&String::from_utf8_lossy(why), 80)));
                }
                out.push(Pkt::Data(data));
            }
        }
        body = &body[len.max(4)..];
    }
    if out.last() != Some(&Pkt::Flush) {
        return Err("cut off git answer".into());
    }
    Ok(out)
}

async fn upload_pack(client: &reqwest::Client, url: &str, body: String, wait: Duration) -> Result<Vec<u8>, (String, Option<DateTime<Utc>>)> {
    let asked = async {
        let mut res = client
            .post(format!("{url}/git-upload-pack"))
            .timeout(wait)
            .header(reqwest::header::USER_AGENT, "git/2 stats.nodentity.xyz")
            .header("Git-Protocol", "version=2")
            .header(reqwest::header::CONTENT_TYPE, "application/x-git-upload-pack-request")
            .body(body)
            .send()
            .await
            .map_err(|_| ("git did not answer".to_owned(), None))?;
        let status = res.status();
        if !status.is_success() {
            return Err((format!("git answered {}", status.as_u16()), wait_until(status.as_u16(), res.headers(), Utc::now())));
        }
        let mut out: Vec<u8> = vec![];
        while let Some(chunk) = res.chunk().await.map_err(|_| ("cut off git answer".to_owned(), None))? {
            if out.len() + chunk.len() > BODY_MAX {
                return Err(("git answer too big".to_owned(), None));
            }
            out.extend_from_slice(&chunk);
        }
        Ok(out)
    };
    tokio::time::timeout(wait, asked).await.unwrap_or_else(|_| Err(("git did not answer in time".into(), None)))
}

fn refs_of(body: &[u8]) -> Result<Vec<(String, String)>, String> {
    let mut out = vec![];
    for p in packets(body)? {
        let Pkt::Data(line) = p else { continue };
        let line = String::from_utf8_lossy(line);
        let mut words = line.split_whitespace();
        let (Some(sha), Some(name)) = (words.next(), words.next()) else { continue };
        if sha_ok(sha) {
            out.push((name.to_owned(), sha.to_owned()));
        }
    }
    Ok(out)
}

fn ls_refs_body(prefixes: &[&str]) -> String {
    let asked: String = prefixes.iter().map(|p| pkt_line(&format!("ref-prefix {p}"))).collect();
    format!("{}{}0001{asked}0000", pkt_line("command=ls-refs"), pkt_line("object-format=sha1"))
}

pub(crate) async fn tag_there(client: &reqwest::Client, url: &str, tag: &str) -> bool {
    let want = format!("refs/tags/{tag}");
    let Ok(body) = upload_pack(client, url, ls_refs_body(&[&want]), REFS_TIMEOUT).await else { return false };
    refs_of(&body).is_ok_and(|refs| refs.iter().any(|(name, _)| *name == want))
}

fn pack_of(body: &[u8]) -> Result<Vec<u8>, String> {
    let mut pack = vec![];
    let mut inside = false;
    for p in packets(body)? {
        let Pkt::Data(data) = p else { continue };
        if !inside {
            inside = data == b"packfile\n";
            continue;
        }
        match data.split_first() {
            Some((1, rest)) => pack.extend_from_slice(rest),
            Some((2, _)) => {}
            _ => return Err("git stopped the pack".into()),
        }
    }
    if inside { Ok(pack) } else { Err("git sent no pack".into()) }
}

fn varint(data: &[u8], at: &mut usize) -> Result<usize, String> {
    let (mut out, mut shift) = (0usize, 0u32);
    loop {
        let b = *data.get(*at).ok_or("bad delta")?;
        *at += 1;
        if shift > 42 {
            return Err("bad delta".into());
        }
        out |= usize::from(b & 0x7f) << shift;
        shift += 7;
        if b & 0x80 == 0 {
            return Ok(out);
        }
    }
}

fn patched(base: &[u8], delta: &[u8]) -> Result<Vec<u8>, String> {
    let mut at = 0;
    if varint(delta, &mut at)? != base.len() {
        return Err("bad delta base".into());
    }
    let size = varint(delta, &mut at)?;
    if size > OBJECT_MAX {
        return Err("git object too big".into());
    }
    let mut out = Vec::with_capacity(size);
    while let Some(&op) = delta.get(at) {
        at += 1;
        let piece = if op & 0x80 != 0 {
            let mut field = |bits: std::ops::Range<u32>| -> Result<usize, String> {
                let mut v = 0usize;
                for (i, bit) in bits.enumerate() {
                    if op & (1 << bit) != 0 {
                        v |= usize::from(*delta.get(at).ok_or("bad delta")?) << (8 * i);
                        at += 1;
                    }
                }
                Ok(v)
            };
            let from = field(0..4)?;
            let len = match field(4..7)? {
                0 => 0x10000,
                n => n,
            };
            base.get(from..from + len).ok_or("bad delta copy")?
        } else if op != 0 {
            let len = usize::from(op);
            at += len;
            delta.get(at - len..at).ok_or("bad delta insert")?
        } else {
            return Err("bad delta".into());
        };
        if out.len() + piece.len() > size {
            return Err("bad delta size".into());
        }
        out.extend_from_slice(piece);
    }
    if out.len() == size { Ok(out) } else { Err("bad delta size".into()) }
}

fn object_name(kind: Kind, data: &[u8]) -> String {
    let mut h = Sha1::new();
    h.update(format!("{} {}\0", kind.name(), data.len()));
    h.update(data);
    hex(&h.finalize())
}

fn objects_of(pack: &[u8]) -> Result<Objects, String> {
    objects_within(pack, UNPACKED_MAX)
}

fn objects_within(pack: &[u8], max: usize) -> Result<Objects, String> {
    let end = pack.len().checked_sub(20).filter(|n| *n >= 12).ok_or("git pack too short")?;
    if &pack[..4] != b"PACK" || pack[4..8] != [0, 0, 0, 2] || Sha1::digest(&pack[..end])[..] != pack[end..] {
        return Err("damaged git pack".into());
    }
    let count = u32::from_be_bytes([pack[8], pack[9], pack[10], pack[11]]);
    let mut out = Objects::new();
    let mut deltas: HashMap<String, Vec<Vec<u8>>> = HashMap::new();
    let mut waiting = 0usize;
    let mut ready: Vec<String> = vec![];
    let mut unpacked = 0usize;
    let mut room = |size: usize| {
        unpacked += size;
        if size > OBJECT_MAX || unpacked > max { Err("git object too big".to_owned()) } else { Ok(()) }
    };
    let mut at = 12;
    for _ in 0..count {
        let first = *pack[..end].get(at).ok_or("cut off git pack")?;
        at += 1;
        let mut size = usize::from(first & 0x0f);
        if first & 0x80 != 0 {
            size |= varint(&pack[..end], &mut at)?.checked_mul(16).ok_or("git object too big")?;
        }
        room(size)?;
        let kind = match (first >> 4) & 7 {
            1 => Some(Kind::Commit),
            2 => Some(Kind::Tree),
            3 => Some(Kind::Blob),
            4 => Some(Kind::Tag),
            7 => None,
            _ => return Err("unknown git object".into()),
        };
        let base = match kind {
            Some(_) => String::new(),
            None => {
                at += 20;
                hex(pack[..end].get(at - 20..at).ok_or("cut off git pack")?)
            }
        };
        let mut zip = flate2::bufread::ZlibDecoder::new(pack.get(at..end).ok_or("cut off git pack")?);
        let mut data = Vec::with_capacity(size);
        (&mut zip).take(size as u64 + 1).read_to_end(&mut data).map_err(|_| "damaged git object")?;
        if data.len() != size {
            return Err("damaged git object".into());
        }
        at += zip.total_in() as usize;
        match kind {
            Some(kind) => {
                let name = object_name(kind, &data);
                ready.push(name.clone());
                out.insert(name, (kind, data));
            }
            None => {
                waiting += 1;
                deltas.entry(base).or_default().push(data);
            }
        }
    }
    if at != end {
        return Err("damaged git pack".into());
    }
    while let Some(base) = ready.pop() {
        for delta in deltas.remove(&base).unwrap_or_default() {
            let Some((kind, data)) = out.get(&base) else { return Err("git pack without its base".into()) };
            let mut head = 0;
            varint(&delta, &mut head)?;
            room(varint(&delta, &mut head)?)?;
            let (kind, data) = (*kind, patched(data, &delta)?);
            let name = object_name(kind, &data);
            out.insert(name.clone(), (kind, data));
            ready.push(name);
            waiting -= 1;
        }
    }
    if waiting > 0 {
        return Err("git pack without its base".into());
    }
    Ok(out)
}

fn commit_of(data: &[u8]) -> Option<Commit> {
    let text = String::from_utf8_lossy(data);
    let (head, message) = text.split_once("\n\n").unwrap_or((&text, ""));
    let mut c = Commit { tree: String::new(), parents: vec![], at: 0, subject: message.lines().next().unwrap_or("").to_owned(), under: message.lines().skip(1).map(str::trim).find(|l| !l.is_empty()).unwrap_or("").to_owned() };
    for line in head.lines() {
        match line.split_once(' ') {
            Some(("tree", sha)) => c.tree = sha.to_owned(),
            Some(("parent", sha)) => c.parents.push(sha.to_owned()),
            Some(("committer", who)) => c.at = who.rsplit(' ').nth(1).and_then(|t| t.parse().ok()).unwrap_or(0),
            _ => {}
        }
    }
    sha_ok(&c.tree).then_some(c)
}

fn entries(objects: &Objects, sha: &str) -> Result<HashMap<String, Entry>, String> {
    let Some((Kind::Tree, mut data)) = objects.get(sha).map(|(k, d)| (*k, d.as_slice())) else { return Err("git left out a tree".into()) };
    let mut out = HashMap::new();
    while !data.is_empty() {
        let space = data.iter().position(|b| *b == b' ').ok_or("bad git tree")?;
        let nul = data.iter().position(|b| *b == 0).filter(|n| *n > space).ok_or("bad git tree")?;
        let mode = String::from_utf8_lossy(&data[..space]).into_owned();
        let name = String::from_utf8(data[space + 1..nul].to_vec()).map_err(|_| "a file name is not text")?;
        let sha = hex(data.get(nul + 1..nul + 21).ok_or("bad git tree")?);
        if out.insert(name, Entry { dir: mode == "40000", mode, sha }).is_some() {
            return Err("bad git tree".into());
        }
        data = &data[nul + 21..];
    }
    Ok(out)
}

fn diff_trees(objects: &Objects, old: Option<&str>, new: Option<&str>, under: &str, out: &mut Vec<Value>) -> Result<(), String> {
    if old == new {
        return Ok(());
    }
    if under.bytes().filter(|b| *b == b'/').count() > FOLDERS_MAX {
        return Err("folders go too deep".into());
    }
    let read = |sha: Option<&str>| sha.map_or_else(|| Ok(HashMap::new()), |s| entries(objects, s));
    let (before, after) = (read(old)?, read(new)?);
    let mut names: Vec<&String> = before.keys().chain(after.keys()).collect::<HashSet<_>>().into_iter().collect();
    names.sort();
    for name in names {
        let (b, a) = (before.get(name), after.get(name));
        if a == b {
            continue;
        }
        let path = format!("{under}{name}");
        let dir = |e: Option<&'_ Entry>| e.filter(|e| e.dir).map(|e| e.sha.clone());
        let (from, to) = (dir(b), dir(a));
        if from.is_some() || to.is_some() {
            diff_trees(objects, from.as_deref(), to.as_deref(), &format!("{path}/"), out)?;
        }
        let status = match (b.filter(|e| !e.dir), a.filter(|e| !e.dir)) {
            (None, None) => continue,
            (None, Some(_)) => "added",
            (Some(_), None) => "removed",
            (Some(_), Some(_)) => "modified",
        };
        let sha = a.filter(|e| !e.dir).or(b).map(|e| e.sha.as_str());
        out.push(json!({ "filename": path, "status": status, "sha": sha }));
    }
    Ok(())
}

fn diff_lists(old: &BTreeMap<String, (String, String)>, new: &BTreeMap<String, (String, String)>) -> Vec<Value> {
    let gone = old.iter().filter(|(path, _)| !new.contains_key(*path)).map(|(path, (_, sha))| json!({ "filename": path, "status": "removed", "sha": sha }));
    let here = new.iter().filter_map(|(path, now)| match old.get(path) {
        None => Some(json!({ "filename": path, "status": "added", "sha": now.1 })),
        Some(was) if was != now => Some(json!({ "filename": path, "status": "modified", "sha": now.1 })),
        Some(_) => None,
    });
    gone.chain(here).collect()
}

fn trimmed(compare: &Value) -> Value {
    let files: Option<Vec<Value>> = compare["files"].as_array().map(|files| {
        files
            .iter()
            .map(|f| {
                let mut kept = json!({ "filename": f["filename"], "status": f["status"], "sha": f["sha"] });
                if f["previous_filename"].is_string() {
                    kept["previous_filename"] = f["previous_filename"].clone();
                }
                kept
            })
            .collect()
    });
    json!({ "status": compare["status"], "files": files })
}

impl Repo {
    async fn ask(&mut self, client: &reqwest::Client, url: &str, body: String, wait: Duration) -> Result<Vec<u8>, String> {
        if let Some(why) = waiting(&self.git_waits) {
            return Err(why);
        }
        upload_pack(client, url, body, wait).await.map_err(|(why, until)| {
            self.git_waits = until;
            until.map(limit).unwrap_or(why)
        })
    }

    async fn fetch(&mut self, client: &reqwest::Client, url: &str, wants: &[&str], args: &[&str]) -> Result<Objects, String> {
        let mut body = format!("{}{}0001{}", pkt_line("command=fetch"), pkt_line("object-format=sha1"), pkt_line("no-progress"));
        for arg in args {
            body.push_str(&pkt_line(arg));
        }
        for want in wants {
            body.push_str(&pkt_line(&format!("want {want}")));
        }
        body.push_str(&pkt_line("done"));
        body.push_str("0000");
        let answer = self.ask(client, url, body, FETCH_TIMEOUT).await?;
        let objects = objects_of(&pack_of(&answer)?)?;
        if wants.iter().any(|w| !objects.contains_key(*w)) {
            return Err("git left out an object".into());
        }
        Ok(objects)
    }

    async fn read_main(&mut self, client: &reqwest::Client, url: &str) -> Result<(), String> {
        let refs = refs_of(&self.ask(client, url, ls_refs_body(&[TAGS, MAIN]), REFS_TIMEOUT).await?)?;
        let head = refs.iter().find(|(name, _)| name == MAIN).map(|(_, sha)| sha.clone()).ok_or("git shows no main")?;
        if head != self.head {
            let objects = self.fetch(client, url, &[&head], &[&format!("deepen {HISTORY_DEPTH}"), "filter tree:0"]).await?;
            let mut commits = HashMap::new();
            for (sha, (_, data)) in objects.into_iter().filter(|(_, (kind, _))| *kind == Kind::Commit) {
                commits.insert(sha, commit_of(&data).ok_or("bad git commit")?);
            }
            self.commits = commits;
            self.head = head;
        }
        self.tags = refs.into_iter().filter_map(|(name, sha)| Some((name.strip_prefix("refs/tags/")?.to_owned(), sha))).collect();
        self.read_at = Some(Utc::now());
        Ok(())
    }

    pub(crate) fn learn_tags(&mut self, tags: &Value) {
        let named = |t: &Value| Some((t["ref"].as_str()?.strip_prefix("refs/tags/")?.to_owned(), t["object"]["sha"].as_str()?.to_owned()));
        self.tags = tags.as_array().into_iter().flatten().filter_map(named).collect();
    }

    fn newest<'a>(&'a self, from: &[&str], count: usize) -> Vec<(&'a str, &'a Commit)> {
        let mut out = vec![];
        let mut seen: HashSet<&str> = HashSet::new();
        let mut next: BinaryHeap<(i64, std::cmp::Reverse<usize>, &str)> = BinaryHeap::new();
        for (sha, c) in from.iter().filter_map(|sha| self.commits.get_key_value(*sha)) {
            if seen.insert(sha) {
                next.push((c.at, std::cmp::Reverse(seen.len()), sha));
            }
        }
        while let Some((_, _, sha)) = next.pop() {
            let Some(c) = self.commits.get(sha) else { continue };
            out.push((sha, c));
            if out.len() >= count {
                break;
            }
            for p in &c.parents {
                if let Some(parent) = self.commits.get(p).filter(|_| seen.insert(p)) {
                    next.push((parent.at, std::cmp::Reverse(seen.len()), p));
                }
            }
        }
        out
    }

    pub(crate) async fn versions(&mut self, client: &reqwest::Client, url: &str) -> Result<(Value, Value), String> {
        self.read_main(client, url).await?;
        let tags = self.tags.iter().map(|(name, sha)| json!({ "ref": format!("refs/tags/{name}"), "object": { "sha": sha } })).collect();
        Ok((tags, self.known_commits(&[&self.head])))
    }

    pub(crate) fn known_commits(&self, from: &[&str]) -> Value {
        self.newest(from, HISTORY_DEPTH)
            .into_iter()
            .map(|(sha, c)| {
                let at = DateTime::from_timestamp(c.at, 0).map(|t| t.format("%Y-%m-%dT%H:%M:%SZ").to_string()).unwrap_or_default();
                json!({ "sha": sha, "commit": { "message": c.subject, "committer": { "date": at } } })
            })
            .collect()
    }

    pub(crate) fn merged(&self) -> (Option<DateTime<Utc>>, Vec<Merge>) {
        let mut names: HashMap<&str, &str> = HashMap::new();
        for (name, sha) in self.tags.iter().filter(|(name, _)| crate::release::tag_ok(name)) {
            names.entry(sha).and_modify(|n| *n = if (name.len(), name.as_str()) > (n.len(), *n) { name } else { *n }).or_insert(name);
        }
        let list = self
            .newest(&[&self.head], HISTORY_DEPTH)
            .into_iter()
            .map(|(sha, c)| {
                let pr = crate::release::pr_of(&c.subject);
                let subject = if c.subject.starts_with("Merge pull request #") && !c.under.is_empty() { &c.under } else { &c.subject };
                let title = match pr {
                    Some(n) => subject.trim().strip_suffix(&format!("(#{n})")).unwrap_or(subject),
                    None => subject,
                };
                Merge { sha: sha.to_owned(), pr, title: crate::release::clean(title, 200), at: c.at, version: names.get(sha).map(|n| (*n).to_owned()) }
            })
            .collect();
        (self.read_at, list)
    }

    fn reaches(&self, from: &str, to: &str) -> Option<bool> {
        let mut seen = HashSet::from([from]);
        let mut next = vec![from];
        let mut cut = false;
        while let Some(sha) = next.pop() {
            if sha == to {
                return Some(true);
            }
            match self.commits.get(sha) {
                Some(c) => next.extend(c.parents.iter().map(String::as_str).filter(|p| seen.insert(p))),
                None => cut = true,
            }
        }
        (!cut).then_some(false)
    }

    fn status(&self, from: &str, to: &str) -> Result<&'static str, String> {
        if from == to {
            return Ok("identical");
        }
        if !self.commits.contains_key(from) || !self.commits.contains_key(to) {
            return Err("a tag is not on main".into());
        }
        if self.reaches(to, from) == Some(true) {
            return Ok("ahead");
        }
        match (self.reaches(to, from), self.reaches(from, to)) {
            (_, Some(true)) => Ok("behind"),
            (Some(false), Some(false)) => Ok("diverged"),
            _ => Err("main goes back too far".into()),
        }
    }

    async fn compare_git(&mut self, client: &reqwest::Client, url: &str, from: &str, to: &str) -> Result<Value, String> {
        let known = |r: &Repo, tag: &str| r.tags.get(tag).filter(|sha| r.commits.contains_key(*sha)).cloned();
        if known(self, from).is_none() || known(self, to).is_none() {
            self.read_main(client, url).await?;
        }
        let find = |tag: &str| known(self, tag).ok_or_else(|| format!("no {tag} on main"));
        let (a, b) = (find(from)?, find(to)?);
        let status = self.status(&a, &b)?;
        let mut files = vec![];
        if a != b {
            let objects = self.fetch(client, url, &[&a, &b], &["deepen 1", "filter blob:none"]).await?;
            let tree = |sha: &str| self.commits.get(sha).map(|c| c.tree.clone()).ok_or("bad git commit");
            diff_trees(&objects, Some(&tree(&a)?), Some(&tree(&b)?), "", &mut files)?;
        }
        Ok(json!({ "status": status, "files": files, "complete": true }))
    }

    pub(crate) async fn api(&mut self, client: &reqwest::Client, url: &str, accept: &str) -> Result<reqwest::Response, String> {
        if let Some(why) = waiting(&self.api_waits) {
            return Err(why);
        }
        let res = client.get(url).header(reqwest::header::USER_AGENT, "stats.nodentity.xyz").header(reqwest::header::ACCEPT, accept).send().await.map_err(|e| crate::monitor::error_text(&e))?;
        let status = res.status();
        if status.is_success() {
            return Ok(res);
        }
        self.api_waits = wait_until(status.as_u16(), res.headers(), Utc::now());
        Err(self.api_waits.map(limit).unwrap_or_else(|| status.as_u16().to_string()))
    }

    pub(crate) async fn api_json(&mut self, client: &reqwest::Client, url: &str) -> Result<Value, String> {
        self.api(client, url, "application/vnd.github+json").await?.json::<Value>().await.map_err(|e| format!("bad json: {e}"))
    }

    async fn api_text(&mut self, client: &reqwest::Client, url: &str) -> Result<String, String> {
        self.api(client, url, "application/vnd.github.raw").await?.text().await.map_err(|e| e.to_string())
    }

    async fn compare_api(&mut self, client: &reqwest::Client, base: &str, from: &str, to: &str) -> Result<Value, String> {
        let mut compared = trimmed(&self.api_json(client, &format!("{base}/compare/{from}...{to}")).await?);
        if compared["files"].as_array().is_some_and(|f| f.len() >= crate::live_follow::GITHUB_FILES_CAP) {
            let old = self.tree_api(client, base, from).await?;
            let new = self.tree_api(client, base, to).await?;
            compared["files"] = json!(diff_lists(&old, &new));
            compared["complete"] = json!(true);
        }
        Ok(compared)
    }

    async fn tree_api(&mut self, client: &reqwest::Client, base: &str, tag: &str) -> Result<BTreeMap<String, (String, String)>, String> {
        let tree = self.api_json(client, &format!("{base}/git/trees/{tag}?recursive=1")).await?;
        if tree["truncated"] != false {
            return Err(format!("github cut off the files of {tag}"));
        }
        let rows = tree["tree"].as_array().ok_or_else(|| format!("no files for {tag}"))?;
        let text = |v: &Value| v.as_str().map(str::to_owned).ok_or_else(|| format!("bad files for {tag}"));
        rows.iter().filter(|r| r["type"] != "tree").map(|r| Ok((text(&r["path"])?, (text(&r["mode"])?, text(&r["sha"])?)))).collect()
    }

    pub(crate) async fn compare(&mut self, client: &reqwest::Client, url: &str, base: &str, from: &str, to: &str) -> Result<Value, String> {
        let key = |r: &Repo| [from, to].map(|t| [t.to_owned(), r.tags.get(t).cloned().unwrap_or_default()]).concat();
        let now = key(self);
        if let Some(c) = self.compared.iter().find(|c| c.key[..] == now[..] && (c.got.is_ok() || c.at.elapsed() < self.error_for)) {
            return c.got.clone();
        }
        let got = match self.compare_git(client, url, from, to).await {
            Ok(v) => Ok(v),
            Err(why) => {
                log::warn!("compare {from} to {to} over git: {why}, asking the api");
                self.compare_api(client, base, from, to).await
            }
        };
        let Ok(key) = <[String; 4]>::try_from(key(self)) else { return got };
        self.compared.retain(|c| c.key != key);
        if self.compared.len() >= KEEP_COMPARES {
            self.compared.remove(0);
        }
        self.compared.push(Compared { key, at: Instant::now(), got: got.clone() });
        got
    }

    pub(crate) async fn file(&mut self, client: &reqwest::Client, url: &str, base: &str, compare: &Value, path: &str, to: &str) -> Result<String, String> {
        let sha = compare["files"].as_array().into_iter().flatten().find(|f| f["filename"].as_str() == Some(path)).and_then(|f| f["sha"].as_str()).filter(|s| sha_ok(s)).map(str::to_owned);
        let key = sha.clone().unwrap_or_else(|| format!("{to}:{path}"));
        if let Some(text) = self.files.get(&key) {
            return Ok(text.clone());
        }
        if let Some((at, why)) = self.unread.get(&key) {
            if at.elapsed() < self.error_for {
                return Err(why.clone());
            }
        }
        let from_git = match &sha {
            Some(sha) => self.fetch(client, url, &[sha], &[]).await.and_then(|mut o| match o.remove(sha) {
                Some((Kind::Blob, data)) => String::from_utf8(data).map_err(|_| "not text".to_owned()),
                _ => Err("git left out a file".into()),
            }),
            None => Err("no file id".into()),
        };
        let got = match from_git {
            Ok(text) => Ok(text),
            Err(why) => {
                log::warn!("{path} at {to} over git: {why}, asking the api");
                self.api_text(client, &format!("{base}/contents/{path}?ref={to}")).await
            }
        };
        if self.files.len() + self.unread.len() >= KEEP_FILES {
            self.files.clear();
            self.unread.clear();
        }
        match &got {
            Ok(text) if sha.is_some() => {
                self.files.insert(key, text.clone());
            }
            Ok(_) => {}
            Err(why) => {
                self.unread.insert(key, (Instant::now(), why.clone()));
            }
        }
        got
    }
}
#[cfg(test)]
pub(crate) mod fake_git {
    use std::io::Write;
    use std::path::PathBuf;
    use std::process::{Command, Stdio};
    use std::sync::{Arc, Mutex};

    use axum::http::StatusCode;
    use axum::response::{IntoResponse, Response};
    use axum::Json;
    use serde_json::{json, Value};

    pub(crate) struct Fake {
        pub(crate) dir: PathBuf,
        pub(crate) api: Vec<String>,
        pub(crate) budget: usize,
        pub(crate) reset: i64,
        pub(crate) git_down: Option<u16>,
        pub(crate) fetch_down: bool,
        pub(crate) blobs_down: bool,
        pub(crate) api_down: bool,
        pub(crate) git: Vec<String>,
        clock: i64,
    }

    pub(crate) type Shared = Arc<Mutex<Fake>>;

    pub(crate) fn git(dir: &std::path::Path, args: &[&str]) -> String {
        let out = Command::new("git")
            .args(["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", "-c", "tag.gpgsign=false", "-c", "init.defaultBranch=main"])
            .args(args)
            .current_dir(dir)
            .env("GIT_CONFIG_GLOBAL", "/dev/null")
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .stdin(Stdio::null())
            .output()
            .unwrap();
        assert!(out.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&out.stderr));
        String::from_utf8_lossy(&out.stdout).trim_end().to_owned()
    }

    pub(crate) fn repo(name: &str) -> Shared {
        let dir = std::env::temp_dir().join(format!("monitor-git-{name}-{}", crate::github_gate::random_hex()));
        std::fs::create_dir_all(&dir).unwrap();
        git(&dir, &["init", "-q"]);
        for key in ["uploadpack.allowFilter", "uploadpack.allowAnySHA1InWant"] {
            git(&dir, &["config", key, "true"]);
        }
        Arc::new(Mutex::new(Fake { dir, api: vec![], budget: 60, reset: chrono::Utc::now().timestamp() + 1800, git_down: None, fetch_down: false, blobs_down: false, api_down: false, git: vec![], clock: 1_797_000_000 }))
    }

    impl Fake {
        pub(crate) fn commit(&mut self, subject: &str, files: &[(&str, &str)], tag: Option<&str>) {
            for (path, text) in files {
                let at = self.dir.join(path);
                std::fs::create_dir_all(at.parent().unwrap()).unwrap();
                std::fs::write(at, text).unwrap();
            }
            git(&self.dir, &["add", "-A"]);
            self.clock += 60;
            let date = format!("@{} +0000", self.clock);
            let out = Command::new("git")
                .args(["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", "commit", "-q", "--allow-empty", "-m", subject])
                .current_dir(&self.dir)
                .env("GIT_CONFIG_GLOBAL", "/dev/null")
                .env("GIT_COMMITTER_DATE", &date)
                .env("GIT_AUTHOR_DATE", &date)
                .output()
                .unwrap();
            assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
            if let Some(tag) = tag {
                git(&self.dir, &["tag", tag]);
            }
        }

        pub(crate) fn history(&self, commits: usize, tag: impl Fn(usize) -> Option<String>) {
            let mut stream = String::new();
            for i in 1..=commits {
                let subject = format!("commit {i} (#{i})");
                stream.push_str(&format!("commit refs/heads/main\nmark :{i}\ncommitter t <t@example.com> {} +0000\ndata {}\n{subject}\n", self.clock + 60 * i as i64, subject.len()));
                if let Some(tag) = tag(i) {
                    stream.push_str(&format!("reset refs/tags/{tag}\nfrom :{i}\n\n"));
                }
            }
            let mut child = Command::new("git").args(["fast-import", "--quiet"]).current_dir(&self.dir).env("GIT_CONFIG_GLOBAL", "/dev/null").stdin(Stdio::piped()).spawn().unwrap();
            child.stdin.take().unwrap().write_all(stream.as_bytes()).unwrap();
            assert!(child.wait().unwrap().success());
        }

        fn answer(&self, path: &str) -> Option<Value> {
            if path.starts_with("git/matching-refs/tags/v") {
                let refs = git(&self.dir, &["for-each-ref", "--format=%(refname) %(objectname)", "refs/tags/v*"]);
                return Some(refs.lines().filter_map(|l| l.split_once(' ')).map(|(r, s)| json!({ "ref": r, "object": { "sha": s } })).collect());
            }
            if path == "commits" {
                let log = git(&self.dir, &["log", "-100", "--format=%H%x09%cd%x09%s", "--date=format-local:%Y-%m-%dT%H:%M:%SZ", "main"]);
                return Some(log.lines().map(|l| l.splitn(3, '\t').collect::<Vec<_>>()).map(|l| json!({ "sha": l[0], "commit": { "message": l[2], "committer": { "date": l[1] } } })).collect());
            }
            if let Some(tag) = path.strip_prefix("git/trees/") {
                let tree = git(&self.dir, &["ls-tree", "-r", "-t", tag]);
                let rows: Vec<Value> = tree.lines().filter_map(|l| l.split_once('\t')).map(|(head, path)| (head.split(' ').collect::<Vec<_>>(), path)).map(|(h, path)| json!({ "mode": h[0], "type": h[1], "sha": h[2], "path": path })).collect();
                return Some(json!({ "tree": rows, "truncated": false }));
            }
            let (from, to) = path.strip_prefix("compare/")?.split_once("...")?;
            let diff = git(&self.dir, &["diff", "--name-status", "--no-renames", from, to]);
            let files: Vec<Value> = diff
                .lines()
                .filter_map(|l| l.split_once('\t'))
                .map(|(s, f)| json!({ "filename": f, "status": match s { "A" => "added", "D" => "removed", _ => "modified" } }))
                .take(crate::live_follow::GITHUB_FILES_CAP)
                .collect();
            Some(json!({ "status": "ahead", "files": files }))
        }
    }

    pub(crate) async fn api(fake: Shared, uri: axum::http::Uri) -> Response {
        let mut f = fake.lock().unwrap();
        let path = uri.path().trim_start_matches("/repos/o/r/").to_owned();
        let limits = |left: usize, reset: i64| [("x-ratelimit-limit", "60".to_owned()), ("x-ratelimit-remaining", left.to_string()), ("x-ratelimit-reset", reset.to_string())];
        if f.api.len() >= f.budget {
            f.api.push(path);
            return (StatusCode::FORBIDDEN, limits(0, f.reset), Json(json!({ "message": "API rate limit exceeded" }))).into_response();
        }
        f.api.push(path.clone());
        if f.api_down {
            return StatusCode::BAD_GATEWAY.into_response();
        }
        let left = f.budget - f.api.len();
        if let Some(file) = path.strip_prefix("contents/") {
            let to = uri.query().and_then(|q| q.strip_prefix("ref=")).unwrap_or("main").to_owned();
            return (limits(left, f.reset), git(&f.dir, &["show", &format!("{to}:{file}")])).into_response();
        }
        match f.answer(&path) {
            Some(v) => (limits(left, f.reset), Json(v)).into_response(),
            None => StatusCode::NOT_FOUND.into_response(),
        }
    }

    pub(crate) async fn upload_pack(fake: Shared, body: axum::body::Bytes) -> Response {
        let (dir, down) = {
            let mut f = fake.lock().unwrap();
            let asked = String::from_utf8_lossy(&body).into_owned();
            let fetch = asked.contains("command=fetch");
            let down = if fetch && (f.fetch_down || (f.blobs_down && !asked.contains("filter "))) { Some(500) } else { f.git_down };
            f.git.push(asked);
            (f.dir.clone(), down)
        };
        if let Some(code) = down {
            return StatusCode::from_u16(code).unwrap().into_response();
        }
        tokio::task::spawn_blocking(move || {
            let mut child = Command::new("git")
                .args(["upload-pack", "--stateless-rpc"])
                .arg(&dir)
                .env("GIT_PROTOCOL", "version=2")
                .env("GIT_CONFIG_GLOBAL", "/dev/null")
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::null())
                .spawn()
                .unwrap();
            child.stdin.take().unwrap().write_all(&body).unwrap();
            child.wait_with_output().unwrap().stdout
        })
        .await
        .unwrap()
        .into_response()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::routing::{get, post};

    async fn serve(fake: &fake_git::Shared) -> String {
        let (a, b) = (fake.clone(), fake.clone());
        let app = axum::Router::new()
            .route("/repos/o/r/{*rest}", get(move |uri: axum::http::Uri| fake_git::api(a.clone(), uri)))
            .route("/o/r.git/git-upload-pack", post(move |body: axum::body::Bytes| fake_git::upload_pack(b.clone(), body)));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        format!("http://{addr}")
    }

    fn drop_repo(fake: &fake_git::Shared) {
        let _ = std::fs::remove_dir_all(&fake.lock().unwrap().dir);
    }

    fn big(n: usize) -> String {
        (0..4000).map(|i| if i == n { format!("changed {n}\n") } else { format!("line {i} of a long file\n") }).collect()
    }

    #[tokio::test]
    async fn git_gives_the_same_versions_and_files_as_the_api() {
        let fake = fake_git::repo("same");
        {
            let mut f = fake.lock().unwrap();
            f.commit("one (#1)", &[("api/src/monitor.rs", &big(1)), ("a/b/c.txt", "x"), ("gone.txt", "x"), ("turns/into.txt", "x")], Some("v900"));
            f.commit("two (#2)", &[("api/src/monitor.rs", &big(2)), ("api/migrations/0002-b.sql", "CREATE TABLE b (c INT);")], Some("v901"));
            let dir = f.dir.clone();
            fake_git::git(&dir, &["checkout", "-q", "-b", "side"]);
            f.commit("side", &[("side.txt", "s")], Some("v990"));
            f.commit("side again", &[("side2.txt", "s")], None);
            fake_git::git(&dir, &["checkout", "-q", "main"]);
            std::fs::remove_file(dir.join("gone.txt")).unwrap();
            std::fs::remove_dir_all(dir.join("turns")).unwrap();
            f.commit("three (#3)", &[("turns", "now a file"), ("with space é.txt", "x")], Some("v902"));
            fake_git::git(&dir, &["merge", "-q", "--no-ff", "-m", "merge side (#4)", "side"]);
            fake_git::git(&dir, &["tag", "v903"]);
            fake_git::git(&dir, &["tag", "-a", "-m", "annotated", "v904"]);
            fake_git::git(&dir, &["config", "core.quotePath", "false"]);
            fake_git::git(&dir, &["gc", "-q"]);
        }
        let base = serve(&fake).await;
        let (url, api) = (format!("{base}/o/r.git"), format!("{base}/repos/o/r"));
        let client = reqwest::Client::new();
        let mut r = Repo::default();
        let (tags, commits) = r.versions(&client, &url).await.unwrap();
        let sorted = |v: &Value, key: fn(&Value) -> String| {
            let mut v = v.as_array().unwrap().clone();
            v.sort_by_key(key);
            v
        };
        let api_tags = Repo::default().api_json(&client, &format!("{api}/git/matching-refs/tags/v")).await.unwrap();
        assert_eq!(sorted(&tags, |t| t["ref"].to_string()), sorted(&api_tags, |t| t["ref"].to_string()));
        let shas: Vec<String> = commits.as_array().unwrap().iter().map(|c| c["sha"].as_str().unwrap().to_owned()).collect();
        let dir = fake.lock().unwrap().dir.clone();
        let mut want: Vec<String> = fake_git::git(&dir, &["log", "--format=%H", "main"]).lines().map(str::to_owned).collect();
        assert_eq!(shas[0], want[0]);
        want.sort();
        let mut got = shas.clone();
        got.sort();
        assert_eq!(got, want);
        assert_eq!(commits[0]["commit"]["message"], "merge side (#4)");
        for (from, to) in [("v900", "v901"), ("v900", "v902"), ("v901", "v902"), ("v900", "v903"), ("v902", "v903"), ("v990", "v903")] {
            let got = r.compare(&client, &url, &api, from, to).await.unwrap();
            let want = Repo::default().api_json(&client, &format!("{api}/compare/{from}...{to}")).await.unwrap();
            let plain = |v: &Value| {
                let mut f: Vec<(String, String)> = v["files"].as_array().unwrap().iter().map(|f| (f["filename"].as_str().unwrap().to_owned(), f["status"].as_str().unwrap().to_owned())).collect();
                f.sort();
                f
            };
            assert_eq!(plain(&got), plain(&want), "{from} to {to}");
            assert_eq!(got["status"], "ahead", "{from} to {to}");
        }
        assert_eq!(r.compare(&client, &url, &api, "v902", "v900").await.unwrap()["status"], "behind");
        assert_eq!(r.compare(&client, &url, &api, "v902", "v990").await.unwrap()["status"], "diverged");
        assert_eq!(r.compare(&client, &url, &api, "v902", "v902").await.unwrap(), json!({ "status": "identical", "files": [], "complete": true }));
        let c = r.compare(&client, &url, &api, "v900", "v901").await.unwrap();
        assert_eq!(r.file(&client, &url, &api, &c, "api/migrations/0002-b.sql", "v901").await.unwrap(), "CREATE TABLE b (c INT);");
        assert_eq!(r.file(&client, &url, &api, &c, "api/src/monitor.rs", "v901").await.unwrap(), big(2), "a file git packs as a delta");
        let asked = fake.lock().unwrap().git.len();
        r.compare(&client, &url, &api, "v900", "v901").await.unwrap();
        r.file(&client, &url, &api, &c, "api/migrations/0002-b.sql", "v901").await.unwrap();
        assert_eq!(fake.lock().unwrap().git.len(), asked, "a pair and a file are asked for once");
        drop_repo(&fake);
    }

    #[tokio::test]
    async fn without_git_the_api_answers_and_a_used_up_limit_waits_for_its_reset() {
        let fake = fake_git::repo("limit");
        {
            let mut f = fake.lock().unwrap();
            f.commit("one (#1)", &[("a", "1")], Some("v900"));
            f.commit("two (#2)", &[("a", "2")], Some("v901"));
            f.commit("three (#3)", &[("a", "3")], Some("v902"));
            f.git_down = Some(500);
            f.budget = 1;
        }
        let base = serve(&fake).await;
        let (url, api) = (format!("{base}/o/r.git"), format!("{base}/repos/o/r"));
        let client = reqwest::Client::new();
        let mut r = Repo { error_for: Duration::ZERO, ..Repo::default() };
        assert_eq!(r.compare(&client, &url, &api, "v900", "v901").await.unwrap()["status"], "ahead");
        let reset = DateTime::from_timestamp(fake.lock().unwrap().reset, 0).unwrap();
        for _ in 0..5 {
            assert_eq!(r.compare(&client, &url, &api, "v901", "v902").await, Err(limit(reset)));
        }
        assert_eq!(fake.lock().unwrap().api.len(), 2, "one refusal, then nothing until the reset");
        assert!(r.compare(&client, &url, &api, "v900", "v901").await.is_ok(), "a known pair needs no github");
        fake.lock().unwrap().budget = 60;
        r.api_waits = Some(Utc::now() - TimeDelta::seconds(1));
        assert!(r.compare(&client, &url, &api, "v901", "v902").await.is_ok(), "after the reset it asks again");
        fake.lock().unwrap().git_down = Some(429);
        assert_eq!(r.versions(&client, &url).await.err().map(|e| e.starts_with(LIMIT)), Some(true));
        let asked = fake.lock().unwrap().git.len();
        assert!(r.versions(&client, &url).await.is_err());
        assert_eq!(fake.lock().unwrap().git.len(), asked, "git is left alone too while it says no");
        drop_repo(&fake);
    }

    #[tokio::test]
    async fn a_change_of_many_files_is_listed_whole_over_git_and_over_the_api() {
        let fake = fake_git::repo("many");
        {
            let mut f = fake.lock().unwrap();
            f.commit("one (#1)", &[("admin/web/a", "1"), ("a/old", "1")], Some("v900"));
            let names: Vec<String> = (0..400).map(|i| format!("a/f{i:03}")).collect();
            let mut files: Vec<(&str, &str)> = names.iter().map(|n| (n.as_str(), "x")).collect();
            files.extend([("admin/web/a", "2"), ("blog/api/migrations/0002-b.sql", "DROP TABLE b;")]);
            std::fs::remove_file(f.dir.join("a/old")).unwrap();
            f.commit("two (#2)", &files, Some("v901"));
        }
        let base = serve(&fake).await;
        let (url, api) = (format!("{base}/o/r.git"), format!("{base}/repos/o/r"));
        let client = reqwest::Client::new();
        for down in [None, Some(500)] {
            fake.lock().unwrap().git_down = down;
            let c = Repo::default().compare(&client, &url, &api, "v900", "v901").await.unwrap();
            assert_eq!(c["files"].as_array().unwrap().len(), 403, "git down: {down:?}");
            let d = crate::live_follow::diff_of(&c);
            assert_eq!((d.admin, d.blog, d.unchecked), (true, true, None));
            assert_eq!(d.migrations, [("blog/api/migrations/0002-b.sql".to_owned(), "added".to_owned())]);
            assert!(c["files"].as_array().unwrap().iter().any(|f| f["filename"] == "a/old" && f["status"] == "removed"));
        }
        drop_repo(&fake);
    }

    #[test]
    fn the_wait_is_what_github_says_and_never_more_than_an_hour() {
        let now = DateTime::from_timestamp(1_797_000_000, 0).unwrap();
        let ask = |status: u16, set: &[(&'static str, String)]| {
            let mut h = reqwest::header::HeaderMap::new();
            for (k, v) in set {
                h.insert(*k, v.parse().unwrap());
            }
            wait_until(status, &h, now).map(|t| (t - now).num_seconds())
        };
        let (left, reset) = (|n: u32| ("x-ratelimit-remaining", n.to_string()), |s: i64| ("x-ratelimit-reset", (now.timestamp() + s).to_string()));
        assert_eq!(ask(403, &[left(0), reset(600)]), Some(600));
        assert_eq!(ask(429, &[("retry-after", "30".into())]), Some(30));
        assert_eq!(ask(403, &[left(12), reset(600)]), None, "a plain refusal is not the limit");
        assert_eq!(ask(403, &[]), None);
        assert_eq!(ask(500, &[left(0), reset(600)]), None);
        assert_eq!(ask(429, &[]), Some(60));
        assert_eq!(ask(403, &[left(0)]), Some(60));
        assert_eq!(ask(403, &[left(0), reset(-500)]), Some(1), "a reset in the past never waits long");
        assert_eq!(ask(403, &[left(0), reset(9_999_999)]), Some(3660));
        assert_eq!(ask(429, &[("retry-after", i64::MAX.to_string())]), Some(60));
        assert!(limit(now).split_whitespace().count() <= 4);
    }

    #[tokio::test]
    async fn a_damaged_or_cut_off_pack_is_an_error_never_a_shorter_answer() {
        let fake = fake_git::repo("damaged");
        {
            let mut f = fake.lock().unwrap();
            f.commit("one", &[("a", &big(1)), ("d/b", "1")], Some("v900"));
            f.commit("two", &[("a", &big(2)), ("d/b", "2")], Some("v901"));
            fake_git::git(&f.dir.clone(), &["gc", "-q"]);
        }
        let base = serve(&fake).await;
        let head = fake_git::git(&fake.lock().unwrap().dir, &["rev-parse", "main"]);
        let body = format!("{}{}0001{}{}{}0000", pkt_line("command=fetch"), pkt_line("object-format=sha1"), pkt_line("no-progress"), pkt_line(&format!("want {head}")), pkt_line("done"));
        let answer = upload_pack(&reqwest::Client::new(), &format!("{base}/o/r.git"), body, FETCH_TIMEOUT).await.unwrap();
        let pack = pack_of(&answer).unwrap();
        assert!(objects_of(&pack).unwrap().contains_key(&head));
        for cut in [0, 1, 4, 11, 12, 20, pack.len() / 2, pack.len() - 1] {
            assert!(objects_of(&pack[..cut]).is_err(), "cut at {cut}");
        }
        for cut in 0..answer.len() {
            assert!(pack_of(&answer[..cut]).and_then(|p| objects_of(&p)).is_err(), "answer cut at {cut}");
        }
        for at in (0..pack.len()).step_by(7) {
            let mut bad = pack.clone();
            bad[at] ^= 0x55;
            assert!(objects_of(&bad).is_err(), "byte {at}");
            let end = bad.len() - 20;
            let sum = Sha1::digest(&bad[..end]);
            bad[end..].copy_from_slice(&sum);
            let _ = objects_of(&bad);
        }
        assert!(packets(b"000dERR nope\n0000").is_err());
        assert!(packets(b"zzzz").is_err() && packets(b"0002").is_err() && packets(b"").is_err());
        assert!(patched(b"abc", &[3, 200, 1, 0x90]).is_err() && patched(b"abc", &[]).is_err() && patched(b"abc", &[3, 3, 0]).is_err());
        assert_eq!(patched(b"abcdef", &[6, 5, 0x91, 2, 3, 2, b'x', b'y']).unwrap(), b"cdexy");
        drop_repo(&fake);
    }

    fn packed(objects: &[(u8, Option<String>, Vec<u8>)]) -> Vec<u8> {
        use std::io::Write;
        let mut out = b"PACK\0\0\0\x02".to_vec();
        out.extend((objects.len() as u32).to_be_bytes());
        for (kind, base, data) in objects {
            let mut size = data.len();
            let mut byte = (kind << 4) | (size & 0x0f) as u8;
            size >>= 4;
            while size > 0 {
                out.push(byte | 0x80);
                byte = (size & 0x7f) as u8;
                size >>= 7;
            }
            out.push(byte);
            if let Some(base) = base {
                out.extend((0..20).map(|i| u8::from_str_radix(&base[i * 2..i * 2 + 2], 16).unwrap()));
            }
            let mut zip = flate2::write::ZlibEncoder::new(vec![], flate2::Compression::fast());
            zip.write_all(data).unwrap();
            out.extend(zip.finish().unwrap());
        }
        let sum = Sha1::digest(&out);
        out.extend(sum);
        out
    }

    #[test]
    fn a_small_pack_cannot_unpack_without_end_and_deltas_come_in_any_order() {
        let first = b"0000".to_vec();
        let mut chain = vec![];
        let mut base = first.clone();
        for n in 1..=3000u32 {
            let next = format!("{n:04}").into_bytes();
            let mut delta = vec![4, 4, 4];
            delta.extend(&next);
            chain.push((7, Some(object_name(Kind::Blob, &base)), delta));
            base = next;
        }
        chain.reverse();
        chain.push((3, None, first));
        let pack = packed(&chain);
        assert_eq!(objects_of(&pack).unwrap().len(), 3001);
        assert!(objects_within(&pack, 20_000).is_err(), "the sum of all objects has a limit too");
        chain.pop();
        assert_eq!(objects_of(&packed(&chain)).err().as_deref(), Some("git pack without its base"));
    }

    fn put_tree(objects: &mut Objects, files: &[(&str, &[u8], &str)]) -> String {
        let mut data = vec![];
        for (mode, name, sha) in files {
            data.extend(mode.as_bytes());
            data.push(b' ');
            data.extend(*name);
            data.push(0);
            data.extend((0..20).map(|i| u8::from_str_radix(&sha[i * 2..i * 2 + 2], 16).unwrap()));
        }
        let name = object_name(Kind::Tree, &data);
        objects.insert(name.clone(), (Kind::Tree, data));
        name
    }

    #[test]
    fn a_tree_that_cannot_be_read_exactly_is_an_error() {
        let (mut objects, a, b) = (Objects::new(), "a".repeat(40), "b".repeat(40));
        let compare = |objects: &Objects, old: &str, new: &str| {
            let mut out = vec![];
            diff_trees(objects, Some(old), Some(new), "", &mut out).map(|()| out.len())
        };
        let old = put_tree(&mut objects, &[("100644", b"0002-\xff.sql", &a)]);
        let new = put_tree(&mut objects, &[("100644", b"0002-\xfe.sql", &b), ("100644", b"0002-\xff.sql", &a)]);
        assert_eq!(compare(&objects, &old, &new), Err("a file name is not text".into()), "two names never become one");
        let plain = put_tree(&mut objects, &[("100644", b"x", &a)]);
        let twice = put_tree(&mut objects, &[("100644", b"x", &b), ("100644", b"x", &a)]);
        assert!(compare(&objects, &plain, &twice).is_err());
        let mut deep = [plain, put_tree(&mut objects, &[("100644", b"x", &b)])];
        for level in 0..5000 {
            if level == 30 {
                assert_eq!(compare(&objects, &deep[0], &deep[1]), Ok(1));
            }
            deep = deep.map(|sha| put_tree(&mut objects, &[("40000", b"d", &sha)]));
        }
        assert_eq!(compare(&objects, &deep[0], &deep[1]), Err("folders go too deep".into()));
    }

    #[tokio::test]
    #[ignore]
    async fn the_real_repo_reads_the_same_over_git_as_with_git_itself() {
        let checkout = std::path::PathBuf::from(std::env::var("REAL_CHECKOUT").unwrap());
        let url = std::env::var("REAL_URL").unwrap();
        let client = reqwest::Client::new();
        let mut r = Repo::default();
        let started = Instant::now();
        let (tags, commits) = r.versions(&client, &url).await.unwrap();
        println!("REAL first read {:?}, {} tags, {} commits known", started.elapsed(), tags.as_array().unwrap().len(), r.commits.len());
        let log = fake_git::git(&checkout, &["log", "-100", "--format=%H", &r.head]);
        let shas: Vec<&str> = commits.as_array().unwrap().iter().take(100).map(|c| c["sha"].as_str().unwrap()).collect();
        assert_eq!(shas, log.lines().collect::<Vec<_>>());
        let mut checked = 0;
        let started = Instant::now();
        let mut names: Vec<u64> = r.tags.iter().filter(|(_, sha)| r.commits.contains_key(*sha)).filter_map(|(t, _)| t[1..].parse().ok()).filter(|n| *n >= 806).collect();
        names.sort();
        let newest = *names.last().unwrap();
        for pair in names.windows(2).map(|w| (w[0], w[1])).chain(names.iter().rev().skip(1).take(25).map(|n| (*n, newest))) {
            let (from, to) = (format!("v{}", pair.0), format!("v{}", pair.1));
            let got = r.compare_git(&client, &url, &from, &to).await.unwrap();
            let mut got: Vec<String> = got["files"].as_array().unwrap().iter().map(|f| format!("{}\t{}", &f["status"].as_str().unwrap()[..1].to_uppercase().replace('R', "D"), f["filename"].as_str().unwrap())).collect();
            let want = fake_git::git(&checkout, &["-c", "core.quotePath=false", "diff", "--name-status", "--no-renames", &format!("refs/tags/{from}"), &format!("refs/tags/{to}")]);
            let mut want: Vec<String> = want.lines().map(|l| l.replacen('T', "M", usize::from(l.starts_with('T')))).collect();
            got.sort();
            want.sort();
            assert_eq!(got, want, "{from} {to}");
            checked += 1;
        }
        println!("REAL {checked} pairs match git diff, {:?} in all", started.elapsed());
    }
}
