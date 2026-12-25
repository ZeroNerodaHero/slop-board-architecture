use std::collections::{BTreeMap, BTreeSet};
use std::sync::LazyLock;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::agent::{Container, Sample};

const MAP: &str = include_str!("architecture.json");
const INTERNET: &str = "(internet)";
const DOCKER: &str = "(docker)";
const DEFAULT_TIER: u8 = 2;

#[derive(Deserialize)]
struct Map {
    services: BTreeMap<String, Service>,
    edges: Vec<MapEdge>,
}

#[derive(Deserialize)]
struct Service {
    tier: u8,
    description: String,
    place: String,
    service: Option<String>,
    slot: Option<String>,
}

#[derive(Deserialize)]
struct MapEdge {
    from: String,
    to: String,
    port: Option<u16>,
    proto: Option<String>,
    what: String,
    dir: Dir,
    #[serde(default)]
    near: bool,
}

#[derive(Deserialize, Serialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "lowercase")]
enum Dir {
    In,
    Out,
    Inter,
}

static STATIC: LazyLock<Map> = LazyLock::new(|| serde_json::from_str(MAP).expect("api/src/architecture.json reads"));

#[derive(Serialize, Debug, PartialEq)]
struct Edge {
    from: String,
    to: String,
    port: Option<u16>,
    proto: Option<String>,
    what: String,
    via: &'static str,
    dir: Dir,
    shared: Option<bool>,
    over: Vec<String>,
}

fn outside(id: &str) -> bool {
    id == INTERNET || id == DOCKER
}

fn place_of(role: &str) -> &'static str {
    if role == "node" {
        "home"
    } else {
        "edge"
    }
}

fn service<'a>(map: &'a Map, c: &Container, place: &str) -> Option<(&'a str, &'a Service)> {
    let by_id = |id: &str| map.services.get_key_value(id).map(|(k, s)| (k.as_str(), s));
    if let Some(slot) = c.name.strip_prefix("slot-").and_then(|rest| rest.split_once('-')).map(|(slot, _)| slot) {
        if let Some((k, s)) = map.services.iter().find(|(_, s)| s.slot.as_deref() == Some(slot)) {
            return Some((k, s));
        }
    }
    let want = c.role.as_deref().or(c.service.as_deref()).unwrap_or(&c.name);
    let here = map.services.iter().find(|(_, s)| s.service.as_deref() == Some(want) && place == s.place);
    here.map(|(k, s)| (k.as_str(), s)).or_else(|| by_id(&c.name)).or_else(|| by_id(want)).or_else(|| c.service.as_deref().and_then(by_id))
}

fn find<'a>(map: &Map, cs: &'a [Container], want: &str, place: &str) -> Option<&'a Container> {
    let is = |c: &&Container| service(map, c, place).is_some_and(|(id, s)| id == want && s.slot.is_none());
    cs.iter().filter(is).find(|c| c.name == want).or_else(|| cs.iter().find(is))
}

fn link(from: &Container, to: &Container, port: Option<u16>, what: String, via: &'static str, dir: Dir) -> Edge {
    let a: BTreeSet<&String> = from.networks.iter().collect();
    let over: Vec<String> = to.networks.iter().filter(|n| a.contains(n)).cloned().collect();
    let known = !from.networks.is_empty() && !to.networks.is_empty();
    Edge { from: from.name.clone(), to: to.name.clone(), port, proto: None, what, via, dir, shared: known.then_some(!over.is_empty()), over }
}

pub(crate) fn map_file() -> &'static str {
    MAP
}

pub(crate) fn graph(s: &Sample, role: &str) -> Value {
    let place = place_of(role);
    let map: &Map = &STATIC;
    let cs = &s.containers;
    let mut edges: Vec<Edge> = vec![];
    let mut used: BTreeSet<&str> = BTreeSet::new();
    for e in &map.edges {
        let (from, to) = (find(map, cs, &e.from, place), find(map, cs, &e.to, place));
        let edge = match (from, to) {
            (Some(a), Some(b)) => link(a, b, e.port, e.what.clone(), "map", e.dir),
            (Some(a), None) if outside(&e.to) => Edge { from: a.name.clone(), to: e.to.clone(), port: e.port, proto: None, what: e.what.clone(), via: "map", dir: e.dir, shared: None, over: vec![] },
            (None, Some(b)) if outside(&e.from) => Edge { from: e.from.clone(), to: b.name.clone(), port: e.port, proto: None, what: e.what.clone(), via: "map", dir: e.dir, shared: None, over: vec![] },
            _ => continue,
        };
        edges.push(Edge { proto: e.proto.clone(), ..edge });
    }
    for c in cs {
        for dep in &c.depends_on {
            let Some(d) = cs.iter().find(|d| d.service.as_deref() == Some(dep.as_str()) && d.project == c.project) else { continue };
            if !edges.iter().any(|e| e.from == c.name && e.to == d.name) {
                edges.push(link(c, d, None, "starts after".into(), "depends_on", Dir::Inter));
            }
        }
        for p in c.ports.iter().filter(|p| p.published.is_some() && !p.loopback) {
            edges.push(Edge {
                from: INTERNET.into(),
                to: c.name.clone(),
                port: p.published,
                proto: Some(p.proto.clone()),
                what: format!("published, to {}/{}", p.port, p.proto),
                via: "published",
                dir: Dir::In,
                shared: None,
                over: vec![],
            });
        }
    }
    for e in &edges {
        for id in [&e.from, &e.to] {
            if outside(id) {
                used.insert(if id == INTERNET { INTERNET } else { DOCKER });
            }
        }
    }
    let mut nodes: Vec<Value> = cs
        .iter()
        .map(|c| {
            let (key, known) = service(map, c, place).unzip();
            json!({
                "id": c.name, "map": key, "name": c.name, "service": c.service, "project": c.project, "image": c.image,
                "state": c.state, "health": c.health, "exit_code": c.exit_code,
                "tier": known.map(|k| k.tier).unwrap_or(DEFAULT_TIER), "description": known.map(|k| k.description.as_str()),
                "networks": c.networks, "ports": c.ports, "cpu_pct": c.cpu_pct, "mem_bytes": c.mem_bytes, "mem_limit": c.mem_limit,
                "rx_bps": c.rx_bps, "tx_bps": c.tx_bps, "restarts": c.restarts, "up_since": c.up_since, "outside": false, "check": c.check, "api": c.api, "tag": tag(c), "role": c.role, "instance": c.instance, "revision": c.revision, "release": c.release, "image_id": c.image_id,
            })
        })
        .collect();
    for id in used {
        let name = if id == INTERNET { "internet" } else { "docker engine" };
        let known = map.services.get(id);
        nodes.push(json!({ "id": id, "name": name, "tier": known.map(|k| k.tier).unwrap_or(0), "description": known.map(|k| k.description.as_str()), "outside": true }));
    }
    let mut networks: BTreeMap<&String, Vec<&String>> = BTreeMap::new();
    for c in cs {
        for n in &c.networks {
            networks.entry(n).or_default().push(&c.name);
        }
    }
    json!({
        "at": s.at,
        "host": { "cpus": s.host.cpus, "mem_total": s.host.mem_total },
        "nodes": nodes,
        "edges": edges,
        "networks": networks.into_iter().map(|(name, members)| json!({ "name": name, "members": members })).collect::<Vec<_>>(),
    })
}

const TAGS: &[(&str, &str)] = &[
    ("caddy", "edge"),
    ("frontend", "edge"),
    ("certs", "edge"),
    ("database", "data"),
    ("postgres", "data"),
    ("redis", "data"),
    ("s3", "data"),
    ("seaweedfs", "data"),
    ("minio", "data"),
    ("api", "app"),
    ("chat", "app"),
    ("events", "app"),
    ("pages", "app"),
    ("voice", "media"),
    ("monitor", "ops"),
    ("agent", "ops"),
    ("fleet", "ops"),
    ("ctl", "ops"),
    ("docker", "ops"),
];

fn tag_of(words: &[&str]) -> &'static str {
    for w in words {
        let tokens: Vec<&str> = w.split(|ch: char| !ch.is_ascii_alphanumeric()).filter(|t| !t.is_empty()).collect();
        if let Some((_, tag)) = TAGS.iter().find(|(k, _)| tokens.contains(k)) {
            return tag;
        }
    }
    "other"
}

pub(crate) fn tag(c: &Container) -> &'static str {
    let image = c.image.rsplit('/').next().unwrap_or(&c.image);
    let words: Vec<&str> = [c.role.as_deref(), c.service.as_deref(), Some(c.name.as_str()), Some(image)].into_iter().flatten().collect();
    tag_of(&words)
}

pub(crate) struct Machine {
    pub(crate) name: String,
    pub(crate) role: &'static str,
    pub(crate) status: Value,
    pub(crate) sample: Option<Sample>,
}

pub(crate) fn merged(machines: &[Machine], probes: &[Probed]) -> Value {
    let map: &Map = &STATIC;
    let id = |m: &str, n: &str| if n == INTERNET { n.to_owned() } else { format!("{m}/{n}") };
    let mut nodes: Vec<Value> = vec![];
    let mut edges: Vec<Value> = vec![];
    let mut seen: BTreeSet<(String, String, String)> = BTreeSet::new();
    let mut internet = false;
    let mut networks: BTreeMap<String, Vec<String>> = BTreeMap::new();
    let mut at = None;
    for m in machines {
        let Some(s) = &m.sample else { continue };
        at = at.max(Some(s.at));
        let g = graph(s, m.role);
        for mut n in g["nodes"].as_array().cloned().unwrap_or_default() {
            let raw = n["id"].as_str().unwrap_or_default().to_owned();
            if raw == INTERNET {
                internet = true;
                continue;
            }
            if raw == DOCKER {
                n["tag"] = json!("ops");
            }
            n["id"] = json!(id(&m.name, &raw));
            n["machine"] = json!(m.name);
            n["at"] = json!(s.at);
            nodes.push(n);
        }
        for mut e in g["edges"].as_array().cloned().unwrap_or_default() {
            let (from, to) = (id(&m.name, e["from"].as_str().unwrap_or_default()), id(&m.name, e["to"].as_str().unwrap_or_default()));
            if !seen.insert((from.clone(), to.clone(), e["what"].as_str().unwrap_or_default().to_owned())) {
                continue;
            }
            e["from"] = json!(from);
            e["to"] = json!(to);
            e["cross"] = json!(false);
            edges.push(e);
        }
        for c in &s.containers {
            for n in &c.networks {
                networks.entry(n.clone()).or_default().push(id(&m.name, &c.name));
            }
        }
    }
    let has = |m: &Machine, want: &str| m.sample.as_ref().and_then(|s| find(map, &s.containers, want, place_of(m.role))).map(|c| c.name.clone());
    let hub = machines.iter().find(|m| m.role == "hub");
    let elsewhere = |here: &str, want: &str| {
        let at = |m: &Machine| has(m, want).map(|c| id(&m.name, &c));
        hub.filter(|h| h.name != here).and_then(at).or_else(|| machines.iter().filter(|m| m.name != here).find_map(at))
    };
    for e in map.edges.iter().filter(|e| !e.near && !outside(&e.from) && !outside(&e.to)) {
        for m in machines {
            let (Some(a), None) = (has(m, &e.from), has(m, &e.to)) else { continue };
            let Some(to) = elsewhere(&m.name, &e.to) else { continue };
            let from = id(&m.name, &a);
            if !seen.insert((from.clone(), to.clone(), e.what.clone())) {
                continue;
            }
            edges.push(json!({ "from": from, "to": to, "port": e.port, "proto": e.proto, "what": e.what, "via": "map", "dir": e.dir, "shared": null, "over": [], "cross": true }));
        }
    }
    if internet {
        let known = map.services.get(INTERNET);
        nodes.push(json!({ "id": INTERNET, "name": "internet", "tier": known.map(|k| k.tier).unwrap_or(0), "description": known.map(|k| k.description.as_str()), "outside": true }));
    }
    let controller = machines.iter().find_map(|m| m.sample.as_ref().and_then(|s| find(map, &s.containers, "fleet", place_of(m.role))).map(|c| (m.name.clone(), id(&m.name, &c.name))));
    let mut out = json!({
        "at": at,
        "fleet": {
            "controller": controller.as_ref().map(|c| &c.1),
            "machine": controller.as_ref().map(|c| &c.0),
            "managed": machines.iter().filter(|m| m.role != "box").map(|m| &m.name).collect::<Vec<_>>(),
            "watched": machines.iter().filter(|m| m.role == "box").map(|m| &m.name).collect::<Vec<_>>(),
        },
        "machines": machines.iter().map(|m| json!({
            "name": m.name, "role": m.role, "status": m.status,
            "at": m.sample.as_ref().map(|s| s.at),
            "host": m.sample.as_ref().map(|s| json!({ "cpus": s.host.cpus, "mem_total": s.host.mem_total })),
            "containers": m.sample.as_ref().map(|s| s.containers.len()).unwrap_or(0),
        })).collect::<Vec<_>>(),
        "nodes": nodes,
        "edges": edges,
        "networks": networks.into_iter().map(|(name, members)| json!({ "name": name, "members": members })).collect::<Vec<_>>(),
    });
    add_probes(&mut out, probes);
    out
}

pub(crate) struct Probed {
    pub(crate) name: String,
    pub(crate) url: String,
    pub(crate) view: Value,
    pub(crate) host: Option<Value>,
}

fn host_of(url: &str) -> String {
    url::Url::parse(url).ok().and_then(|u| u.host_str().map(str::to_owned)).unwrap_or_else(|| url.to_owned())
}

pub(crate) fn add_probes(g: &mut Value, probes: &[Probed]) {
    let map: &Map = &STATIC;
    for p in probes {
        let Some(nodes) = g["nodes"].as_array_mut() else { return };
        let here = nodes.iter_mut().find(|n| n["outside"] != true && n["remote"] != true && (n["id"] == p.name.as_str() || n["name"] == p.name.as_str() || n["service"] == p.name.as_str()));
        if let Some(n) = here {
            n["probe"] = p.view.clone();
            continue;
        }
        let Some(api) = nodes.iter().find(|n| n["outside"] != true && n["remote"] != true && (n["service"] == "api" || n["name"] == "api" || n["id"] == "api")).and_then(|n| n["id"].as_str()).map(str::to_owned) else { continue };
        if nodes.iter().any(|n| n["id"] == p.name.as_str()) {
            continue;
        }
        let known = map.services.get(&p.name);
        let probe_up = p.view["status"] == "up";
        let host_down = p.host.as_ref().is_some_and(|h| h["status"] == "down");
        let lane = match &p.host {
            Some(h) => format!("box {}", h["name"].as_str().unwrap_or(&p.name)),
            None => format!("another box, {}", host_of(&p.url)),
        };
        nodes.push(json!({
            "id": p.name, "name": p.name, "remote": true, "lane": lane, "url": p.url,
            "state": if probe_up && !host_down { "running" } else { "down" },
            "tier": known.map(|k| k.tier).unwrap_or(DEFAULT_TIER), "description": known.map(|k| k.description.as_str()),
            "networks": [], "ports": [], "outside": false, "probe": p.view, "box": p.host, "map": known.map(|_| &p.name), "tag": tag_of(&[&p.name]),
        }));
        let mut add: Vec<Edge> = vec![Edge {
            from: api,
            to: p.name.clone(),
            port: None,
            proto: None,
            what: format!("{} on another box, which the monitor probes", host_of(&p.url)),
            via: "probe",
            dir: Dir::Out,
            shared: None,
            over: vec![],
        }];
        for e in map.edges.iter().filter(|e| e.from == p.name && outside(&e.to)) {
            add.push(Edge { from: p.name.clone(), to: e.to.clone(), port: e.port, proto: e.proto.clone(), what: e.what.clone(), via: "map", dir: e.dir, shared: None, over: vec![] });
            if !nodes.iter().any(|n| n["id"] == e.to.as_str()) {
                let o = map.services.get(&e.to);
                let name = if e.to == INTERNET { "internet" } else { "docker engine" };
                nodes.push(json!({ "id": e.to, "name": name, "tier": o.map(|k| k.tier).unwrap_or(0), "description": o.map(|k| k.description.as_str()), "outside": true }));
            }
        }
        if let Some(edges) = g["edges"].as_array_mut() {
            edges.extend(add.iter().map(|e| serde_json::to_value(e).unwrap_or(Value::Null)));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::agent::Port;

    fn c(name: &str, service: &str, networks: &[&str], depends_on: &[&str]) -> Container {
        Container {
            name: name.into(),
            service: Some(service.into()),
            project: Some("nodentity".into()),
            state: "running".into(),
            networks: networks.iter().map(|n| n.to_string()).collect(),
            depends_on: depends_on.iter().map(|n| n.to_string()).collect(),
            ..Default::default()
        }
    }

    #[test]
    fn the_static_map_reads() {
        assert!(STATIC.edges.len() > 10);
        assert_eq!(STATIC.services.get("frontend").map(|s| s.tier), Some(1));
        for e in &STATIC.edges {
            for id in [&e.from, &e.to] {
                assert!(STATIC.services.contains_key(id), "{id} has no service in the map");
            }
        }
        for (name, s) in &STATIC.services {
            assert!(!s.description.trim().is_empty(), "{name} has no description");
            assert!(s.slot.is_none() || s.place == "home", "{name} is a slot, and slots run at home");
        }
    }

    #[test]
    fn edges_from_the_map_depends_on_and_published_ports() {
        let mut front = c("frontend", "frontend", &["nodentity_default", "nodentity_stats"], &["api"]);
        front.ports = vec![
            Port { port: 443, proto: "tcp".into(), published: Some(443), loopback: false },
            Port { port: 3002, proto: "tcp".into(), published: Some(3002), loopback: true },
        ];
        let mut cs = vec![
            front,
            c("api", "api", &["nodentity_default"], &["database", "redis"]),
            c("database", "database", &["nodentity_default"], &[]),
            c("redis", "redis", &["nodentity_default"], &[]),
            c("agent", "agent", &["nodentity_default"], &[]),
            c("monitor-test", "monitor", &["monitor-test_default"], &[]),
        ];
        cs[5].project = Some("monitor-test".into());
        let s = Sample { containers: cs, ..Default::default() };
        let g = graph(&s, "box");
        let edges: Vec<(String, String, String)> = g["edges"].as_array().unwrap().iter().map(|e| (e["from"].as_str().unwrap().into(), e["to"].as_str().unwrap().into(), e["via"].as_str().unwrap().into())).collect();
        let has = |f: &str, t: &str, via: &str| edges.contains(&(f.into(), t.into(), via.into()));
        assert!(has("frontend", "api", "map"));
        assert!(!has("frontend", "api", "depends_on"), "a depends_on that the map already draws is not drawn twice");
        assert!(has("api", "database", "map"));
        assert!(has("agent", "(docker)", "map"));
        assert!(has("(internet)", "frontend", "published"));
        assert_eq!(edges.iter().filter(|e| e.0 == "(internet)").count(), 1, "a loopback port is not from the internet");
        let mon = g["edges"].as_array().unwrap().iter().find(|e| e["from"] == "monitor-test").unwrap();
        assert_eq!((mon["to"].as_str(), mon["shared"].as_bool()), (Some("frontend"), Some(false)));
        let api_db = g["edges"].as_array().unwrap().iter().find(|e| e["from"] == "api" && e["to"] == "database").unwrap();
        assert_eq!((api_db["shared"].as_bool(), api_db["port"].as_u64()), (Some(true), Some(5432)));
        assert!(g["nodes"].as_array().unwrap().iter().any(|n| n["id"] == "(docker)" && n["outside"] == true));
        let mon_node = g["nodes"].as_array().unwrap().iter().find(|n| n["id"] == "monitor-test").unwrap();
        assert_eq!(mon_node["tier"], 2);
        assert_eq!(mon_node["map"], "monitor", "found by its compose service");
        let dir = |f: &str, t: &str| g["edges"].as_array().unwrap().iter().find(|e| e["from"] == f && e["to"] == t).unwrap()["dir"].clone();
        assert_eq!((dir("frontend", "api"), dir("api", "database"), dir("(internet)", "frontend")), (json!("in"), json!("inter"), json!("in")));
        let stats = g["networks"].as_array().unwrap().iter().find(|n| n["name"] == "nodentity_stats").unwrap();
        assert_eq!(stats["members"], json!(["frontend"]));
    }

    #[test]
    fn voice_is_drawn_only_when_it_runs() {
        let base = || vec![c("api", "api", &["nodentity_default"], &[]), c("agent", "agent", &["nodentity_default"], &[])];
        let edges = |g: &Value| g["edges"].as_array().unwrap().iter().map(|e| (e["from"].as_str().unwrap().to_owned(), e["to"].as_str().unwrap().to_owned())).collect::<Vec<_>>();
        let off = graph(&Sample { containers: base(), ..Default::default() }, "box");
        assert!(!edges(&off).iter().any(|(f, t)| f == "voice" || t == "voice"));
        assert!(!off["nodes"].as_array().unwrap().iter().any(|n| n["id"] == "voice" || n["id"] == "(internet)"));
        let mut cs = base();
        cs.push(c("voice", "voice", &["nodentity_default"], &[]));
        let on = graph(&Sample { containers: cs, ..Default::default() }, "box");
        let e = edges(&on);
        for (f, t) in [("voice", "api"), ("voice", "(internet)"), ("agent", "voice")] {
            assert!(e.contains(&(f.into(), t.into())), "{f} -> {t}");
        }
        let voice = on["nodes"].as_array().unwrap().iter().find(|n| n["id"] == "voice").unwrap();
        assert_eq!(voice["tier"], 3);
    }

    #[test]
    fn a_container_is_its_box_on_its_own_machine() {
        let instance = |name: &str| Container { role: Some("api".into()), ..c(name, name, &["x"], &[]) };
        let m = |name: &str, role: &'static str, containers: Vec<Container>| Machine { name: name.into(), role, status: json!({ "status": "up" }), sample: Some(Sample { containers, ..Default::default() }) };
        let edge = vec![c("nodentity-frontend-1", "frontend", &["x"], &[]), c("agent", "agent", &["x"], &[]), c("nodentity-voice-1", "voice", &["x"], &[])];
        let home = vec![instance("api"), instance("api-2"), c("agent", "agent", &["x"], &[]), c("agent-docker", "agent-docker", &["x"], &[]), c("database", "database", &["x"], &[]), c("slot-beta-api-1", "api", &["y"], &[]), c("odd", "odd", &["x"], &[])];
        let g = merged(&[m("a", "hub", edge), m("b", "node", home)], &[]);
        let at = |id: &str| g["nodes"].as_array().unwrap().iter().find(|n| n["id"] == id).unwrap_or_else(|| panic!("no {id}"))["map"].clone();
        for (id, want) in [("a/nodentity-frontend-1", "frontend"), ("a/agent", "edge-agent"), ("b/agent", "agent"), ("b/api", "api"), ("b/api-2", "api"), ("b/slot-beta-api-1", "beta")] {
            assert_eq!(at(id), want, "{id}");
        }
        let alone = |role: &str| graph(&Sample { containers: vec![c("agent", "agent", &["x"], &[]), c("agent-docker", "agent-docker", &["x"], &[]), c("voice", "voice", &["x"], &[])], ..Default::default() }, role)["edges"].as_array().unwrap().iter().filter(|e| e["from"] == "agent").map(|e| e["to"].as_str().unwrap().to_owned()).collect::<Vec<_>>();
        assert_eq!(alone("node"), ["agent-docker"], "one home machine by itself");
        assert_eq!(alone("hub"), ["(docker)", "voice"], "the edge machine by itself");
        assert_eq!(at("b/odd"), Value::Null, "a container the map does not know has no box");
        let edges: Vec<(&str, &str, bool)> = g["edges"].as_array().unwrap().iter().map(|e| (e["from"].as_str().unwrap(), e["to"].as_str().unwrap(), e["cross"] == true)).collect();
        assert!(edges.contains(&("a/nodentity-frontend-1", "b/api", true)), "the front door reaches the main server at home");
        assert!(edges.contains(&("b/api", "b/database", false)));
        assert!(edges.contains(&("b/agent", "b/agent-docker", false)));
        assert!(!edges.iter().any(|(f, t, _)| *f == "a/agent" && t.starts_with("b/")), "the edge meter never reads the home machine");
        assert!(!edges.iter().any(|(f, t, _)| *f == "b/agent" && t.starts_with("a/") && *t != "a/monitor"), "the home meter never reads the edge machine");
    }

    fn probed(status: &str, host: Option<&str>) -> Probed {
        Probed {
            name: "voice".into(),
            url: "https://voice.nodentity.xyz".into(),
            view: json!({ "name": "voice", "status": status, "http_status": 404 }),
            host: host.map(|s| json!({ "name": "voice", "status": s })),
        }
    }

    #[test]
    fn a_probe_is_one_node_beside_the_api_or_on_its_own_container() {
        let ids = |g: &Value| g["nodes"].as_array().unwrap().iter().map(|n| n["id"].as_str().unwrap().to_owned()).collect::<Vec<_>>();
        let pairs = |g: &Value| g["edges"].as_array().unwrap().iter().map(|e| (e["from"].as_str().unwrap().to_owned(), e["to"].as_str().unwrap().to_owned(), e["via"].as_str().unwrap().to_owned())).collect::<Vec<_>>();
        let main = || graph(&Sample { containers: vec![c("api", "api", &["nodentity_default"], &[])], ..Default::default() }, "box");

        let mut g = main();
        add_probes(&mut g, &[probed("up", None)]);
        assert_eq!(ids(&g).iter().filter(|i| *i == "voice").count(), 1);
        let voice = g["nodes"].as_array().unwrap().iter().find(|n| n["id"] == "voice").unwrap();
        assert_eq!((voice["remote"].as_bool(), voice["state"].as_str(), voice["tier"].as_u64()), (Some(true), Some("running"), Some(3)));
        assert_eq!(voice["lane"], "another box, voice.nodentity.xyz");
        assert_eq!(voice["probe"]["http_status"], 404);
        assert!(pairs(&g).contains(&("api".into(), "voice".into(), "probe".into())));
        assert!(pairs(&g).contains(&("voice".into(), "(internet)".into(), "map".into())));
        assert!(ids(&g).contains(&"(internet)".to_owned()));

        let mut g = main();
        add_probes(&mut g, &[probed("down", None)]);
        assert_eq!(g["nodes"].as_array().unwrap().iter().find(|n| n["id"] == "voice").unwrap()["state"], "down", "a failed probe keeps the node, down");

        let mut g = main();
        add_probes(&mut g, &[probed("up", Some("down"))]);
        let voice = g["nodes"].as_array().unwrap().iter().find(|n| n["id"] == "voice").unwrap();
        assert_eq!((voice["state"].as_str(), voice["lane"].as_str(), voice["box"]["status"].as_str()), (Some("down"), Some("box voice"), Some("down")));

        let mut g = graph(&Sample { containers: vec![c("voice", "voice", &["voice_default"], &[]), c("agent", "agent", &["voice_default"], &[])], ..Default::default() }, "box");
        add_probes(&mut g, &[probed("up", Some("up"))]);
        assert_eq!(ids(&g).iter().filter(|i| *i == "voice").count(), 1, "the box's own voice container takes the probe, no second node");
        let voice = g["nodes"].as_array().unwrap().iter().find(|n| n["id"] == "voice").unwrap();
        assert_eq!((voice["probe"]["status"].as_str(), voice["remote"].as_bool()), (Some("up"), None));
        assert!(!pairs(&g).iter().any(|(_, _, via)| via == "probe"));

        let mut g = graph(&Sample { containers: vec![c("database", "database", &["x"], &[])], ..Default::default() }, "box");
        add_probes(&mut g, &[probed("up", None)]);
        assert!(!ids(&g).contains(&"voice".to_owned()), "no api on the box, nothing to hang the probe off");
    }

    #[test]
    fn tags_come_from_the_role_service_name_or_image() {
        let mut x = c("nodentity-database-1", "database", &[], &[]);
        assert_eq!(tag(&x), "data");
        x.service = Some("database-replica".into());
        assert_eq!(tag(&x), "data");
        for (service, want) in [("frontend", "edge"), ("monitor-caddy", "edge"), ("api", "app"), ("chat", "app"), ("pages", "app"), ("voice", "media"), ("agent", "ops"), ("node-ctl", "ops"), ("agent-docker", "ops"), ("fleet", "ops"), ("monitor", "ops"), ("s3", "data"), ("redis-replica", "data")] {
            assert_eq!(tag(&c(service, service, &[], &[])), want, "{service}");
        }
        let mut blob = c("blob", "blob", &[], &[]);
        assert_eq!(tag(&blob), "other");
        blob.image = "chrislusf/seaweedfs:3.80".into();
        assert_eq!(tag(&blob), "data", "the image when the names say nothing");
        let mut second = c("api-2", "api-2", &[], &[]);
        second.role = Some("api".into());
        assert_eq!(tag(&second), "app");
    }

    #[test]
    fn every_machine_in_one_graph_with_edges_across_machines() {
        let hub = vec![
            c("frontend", "frontend", &["nodentity_default"], &[]),
            c("api", "api", &["nodentity_default"], &[]),
            c("database", "database", &["nodentity_default"], &[]),
            c("redis", "redis", &["nodentity_default"], &[]),
            c("voice", "voice", &["nodentity_default"], &[]),
            c("agent", "agent", &["nodentity_default"], &[]),
        ];
        let instance = |name: &str, service: &str, i: u8| Container { role: Some("api".into()), instance: Some(i), ..c(name, service, &["nodentity_default"], &[]) };
        let node = vec![
            instance("api", "api", 1),
            instance("api-2", "api-2", 2),
            c("chat", "chat", &["nodentity_default"], &[]),
            c("database-replica", "database-replica", &["nodentity_default"], &[]),
            c("agent", "agent", &["nodentity_default"], &[]),
        ];
        let m = |name: &str, role: &'static str, cs: Option<Vec<Container>>| Machine { name: name.into(), role, status: json!({ "status": "up" }), sample: cs.map(|containers| Sample { containers, ..Default::default() }) };
        let g = merged(&[m("edge", "hub", Some(hub)), m("home", "node", Some(node)), m("dead", "box", None)], &[]);
        let node_of = |id: &str| g["nodes"].as_array().unwrap().iter().find(|n| n["id"] == id).cloned();
        let api = node_of("home/api").expect("the node's api, by machine");
        assert_eq!((api["machine"].as_str(), api["name"].as_str(), api["tag"].as_str()), (Some("home"), Some("api"), Some("app")));
        let second = node_of("home/api-2").expect("the second api instance");
        assert_eq!((second["service"].as_str(), second["role"].as_str(), second["instance"].as_u64()), (Some("api-2"), Some("api"), Some(2)), "replicas say whose instance they are");
        assert!(node_of("edge/api").unwrap()["role"].is_null());
        assert_eq!(node_of("home/database-replica").unwrap()["tag"], "data");
        assert_eq!(node_of("edge/(docker)").unwrap()["tag"], "ops");
        assert_eq!(g["nodes"].as_array().unwrap().iter().filter(|n| n["name"] == "internet").count(), 1);
        assert!(node_of("(internet)").is_some(), "one internet, not one per machine");
        let edges: Vec<(String, String, bool)> = g["edges"].as_array().unwrap().iter().map(|e| (e["from"].as_str().unwrap().into(), e["to"].as_str().unwrap().into(), e["cross"].as_bool().unwrap())).collect();
        let has = |f: &str, t: &str, cross: bool| edges.contains(&(f.into(), t.into(), cross));
        assert!(has("edge/frontend", "edge/api", false));
        assert!(has("home/api", "edge/database", true), "a node's api reaches the hub's postgres");
        assert!(has("home/chat", "edge/redis", true));
        assert!(has("home/api", "edge/voice", true));
        assert!(has("edge/frontend", "home/chat", true), "the hub has no chat of its own, so its front door goes to the node's");
        assert!(!edges.iter().any(|(f, t, cross)| *cross && f == "edge/frontend" && t == "home/api"), "what the hub runs itself it does not ask for elsewhere");
        let run = merged(&[m("edge", "hub", Some(vec![c("nodentity-fleet-1", "fleet", &[], &[])])), m("home", "node", Some(vec![]))], &[]);
        assert_eq!((run["fleet"]["controller"].as_str(), run["fleet"]["machine"].as_str()), (Some("edge/nodentity-fleet-1"), Some("edge")), "the controller by its compose service");
        let flat = merged(&[m("a", "box", Some(vec![c("database", "database", &[], &[])])), m("b", "box", Some(vec![c("api", "api", &[], &[])]))], &[]);
        assert!(flat["edges"].as_array().unwrap().iter().any(|e| e["from"] == "b/api" && e["to"] == "a/database" && e["cross"] == true), "no hub: the first other box that has it");
        assert!(has("home/agent", "home/api", false));
        assert!(!has("edge/api", "home/database-replica", true));
        let mut keys: Vec<_> = g["edges"].as_array().unwrap().iter().map(|e| (e["from"].to_string(), e["to"].to_string(), e["what"].to_string())).collect();
        let n = keys.len();
        keys.sort();
        keys.dedup();
        assert_eq!(keys.len(), n, "no edge twice");
        assert_eq!(g["fleet"]["controller"], Value::Null, "no fleet container, no controller");
        assert_eq!(g["fleet"]["managed"], json!(["edge", "home"]));
        assert_eq!(g["fleet"]["watched"], json!(["dead"]));
        let ms = g["machines"].as_array().unwrap();
        assert_eq!(ms.iter().map(|m| m["name"].as_str().unwrap()).collect::<Vec<_>>(), vec!["edge", "home", "dead"]);
        assert_eq!((ms[2]["containers"].as_u64(), ms[2]["role"].as_str()), (Some(0), Some("box")));

        let mut with = merged(&[m("edge", "hub", Some(vec![c("api", "api", &["x"], &[])]))], &[probed("up", None)]);
        let voice = with["nodes"].as_array_mut().unwrap().iter().find(|n| n["id"] == "voice").cloned().unwrap();
        assert_eq!((voice["remote"].as_bool(), voice["tag"].as_str()), (Some(true), Some("media")));
        assert!(with["edges"].as_array().unwrap().iter().any(|e| e["from"] == "edge/api" && e["to"] == "voice"));
    }

    #[test]
    fn depends_on_fills_what_the_map_does_not_know() {
        let s = Sample { containers: vec![c("worker", "worker", &["x"], &["queue"]), c("queue", "queue", &["x"], &[])], ..Default::default() };
        let g = graph(&s, "box");
        let e = &g["edges"][0];
        assert_eq!((e["from"].as_str(), e["to"].as_str(), e["via"].as_str(), e["shared"].as_bool()), (Some("worker"), Some("queue"), Some("depends_on"), Some(true)));
    }
}
