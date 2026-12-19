#!/usr/bin/env python3
import argparse
import datetime
import hashlib
import hmac
import json
import math
import os
import secrets
import shlex
import signal
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

OLD_TABLES = ("streamers", "about_files", "oauth_identities")
GRID_PRESETS = (8, 16, 32)
LEGACY_COLS = 10
NEW_COLS = 16
OLD_COLS = 12
DOC_V = 3
ROWS_MAX = 100
H_MAX = 20
UNIT_PX = 66
CHARS_PER_CELL = 9
SPAN_MIN = 3
SPAN_MAX = 12
PRESETS = 3
FILE_KINDS = ("image", "video", "sound")
CURRENT_KINDS = ("heading", "text", "image", "socials")
SCRATCH_PREFIX = "about_import_"


class Halt(Exception):
    pass


def js_round(x):
    return math.floor(x + 0.5)


def rows_max(cols):
    return ROWS_MAX * cols // LEGACY_COLS


def h_max(cols):
    return H_MAX * cols // LEGACY_COLS


def ext_old(kind, mime):
    known = {
        "image/png": "png",
        "image/jpeg": "jpg",
        "image/gif": "gif",
        "image/webp": "webp",
        "video/mp4": "mp4",
        "video/webm": "webm",
        "audio/mpeg": "mp3",
        "audio/mp4": "m4a",
    }
    if mime in known:
        return known[mime]
    return "html" if kind == "text" else "bin"


def ext_new(mime):
    known = {
        "image/png": "png",
        "image/jpeg": "jpg",
        "image/gif": "gif",
        "image/webp": "webp",
        "video/mp4": "mp4",
        "video/webm": "webm",
    }
    return known.get(mime, "bin")


def about_key(row, file_id, ext):
    return f"about/{row}/{file_id}.{ext}"


def as_int(v, fallback=0):
    if isinstance(v, bool):
        return fallback
    if isinstance(v, int):
        return v
    if isinstance(v, float) and v.is_integer():
        return int(v)
    return fallback


def blocks_of(doc):
    if not isinstance(doc, dict):
        return []
    blocks = doc.get("blocks")
    if not isinstance(blocks, list):
        return []
    return [b for b in blocks if isinstance(b, dict)]


def is_empty_doc(doc):
    return not blocks_of(doc)


def slots_empty(slots):
    return not isinstance(slots, list) or all(is_empty_doc(s) for s in slots[:PRESETS])


def good_cols(cols):
    return cols == LEGACY_COLS or cols in GRID_PRESETS


def old_doc_cols(doc):
    v = as_int(doc.get("v"))
    cols = as_int(doc.get("cols"))
    if v < DOC_V:
        return LEGACY_COLS
    if cols == 0 and not blocks_of(doc):
        return NEW_COLS
    return cols if good_cols(cols) else LEGACY_COLS


def default_span(kind):
    if kind in ("heading", "gallery", "divider"):
        return 12
    if kind in ("buttons", "socials", "schedule", "sound", "stats"):
        return 4
    return 6


def old_default_rows(kind):
    if kind in ("panel", "image", "gallery", "schedule", "clip"):
        return 3
    if kind in ("socials", "sound", "stats", "divider"):
        return 1
    return 2


def text_rows(b, w, cols):
    per = max(w * CHARS_PER_CELL * LEGACY_COLS // cols, 8)
    title = b.get("title") if isinstance(b.get("title"), str) else ""
    lines = int(b.get("kind") == "panel" and bool(title.strip())) + int(b.get("kind") == "schedule")
    longest = None
    if b.get("kind") == "schedule":
        days = b.get("days") if isinstance(b.get("days"), list) else []
        lens = [len(" ".join(d.split())) for d in days if isinstance(d, str)]
        lens = [n for n in lens if n > 0]
        longest = max((-(-n // per) for n in lens), default=None)
    if longest is not None:
        lines += longest
    else:
        md = b.get("md") if isinstance(b.get("md"), str) else ""
        for line in md.splitlines():
            n = len(line.strip())
            if n > 0:
                lines += -(-n // per)
    px = lines * 20 + 28
    unit = UNIT_PX * LEGACY_COLS
    return (px * cols + unit - 1) // unit


def rows_for(b, w, cols):
    d = old_default_rows(b.get("kind"))
    if b.get("kind") in ("text", "quote", "panel", "schedule"):
        return min(max(d, text_rows(b, w, cols)), h_max(cols))
    return d


def to_ten(x):
    return (x * LEGACY_COLS * 2 + OLD_COLS) // (OLD_COLS * 2)


def flow(blocks):
    out = []
    x, row, tallest = 0, 1, 0
    for b in blocks:
        span = as_int(b.get("span"))
        span = default_span(b.get("kind")) if span <= 0 else min(max(span, SPAN_MIN), SPAN_MAX)
        if x + span > OLD_COLS:
            row += tallest
            x = 0
            tallest = 0
        start = to_ten(x)
        w = max(to_ten(x + span) - start, 1)
        h = rows_for(b, w, LEGACY_COLS)
        placed = dict(b)
        placed.pop("span", None)
        placed.update(col=start + 1, row=row, w=w, h=h)
        out.append(placed)
        x += span
        tallest = max(tallest, h)
    return out


def overlaps(a, b):
    return a["col"] < b["col"] + b["w"] and b["col"] < a["col"] + a["w"] and a["row"] < b["row"] + b["h"] and b["row"] < a["row"] + a["h"]


def on_grid(r, cols):
    return r["col"] >= 1 and r["w"] >= 1 and r["col"] + r["w"] - 1 <= cols and r["row"] >= 1 and r["h"] >= 1 and r["h"] <= h_max(cols) and r["row"] + r["h"] - 1 <= rows_max(cols)


def fits(placed, r, cols):
    return on_grid(r, cols) and not any(overlaps(p, r) for p in placed)


def free_spot(placed, w, h, cols):
    row = 1
    while row + h - 1 <= rows_max(cols):
        for col in range(1, cols - w + 2):
            r = {"col": col, "row": row, "w": w, "h": h}
            if fits(placed, r, cols):
                return r
        row += 1
    used = max((p["row"] + p["h"] - 1 for p in placed), default=0)
    return {"col": 1, "row": used + 1, "w": w, "h": h}


def rescaled(blocks, frm, to):
    if frm == to:
        return [dict(b) for b in blocks]
    k = to / frm
    placed = []
    order = sorted(range(len(blocks)), key=lambda i: (blocks[i]["row"], blocks[i]["col"]))
    at = {}
    for i in order:
        b = blocks[i]
        w = min(to, max(1, js_round(b["w"] * k)))
        h = min(h_max(to), max(1, js_round(b["h"] * k)))
        r = dict(b, w=w, h=h, col=min(to - w + 1, max(1, js_round((b["col"] - 1) * k) + 1)), row=max(1, js_round((b["row"] - 1) * k) + 1))
        while r["row"] + h - 1 <= rows_max(to) and any(overlaps(p, r) for p in placed):
            r["row"] += 1
        if fits(placed, r, to):
            placed.append(r)
            at[i] = r
            continue
        for spot in (free_spot(placed, w, h, to), free_spot(placed, 1, 1, to)):
            if fits(placed, spot, to):
                r = dict(b, **spot)
                placed.append(r)
                at[i] = r
                break
    if len(at) != len(blocks):
        raise Halt(f"{len(blocks) - len(at)} blocks did not fit on {to} columns")
    return [at[i] for i in range(len(blocks))]


def settled(blocks, cols):
    out = []
    used = 0
    for raw in blocks:
        b = dict(raw)
        w, h = as_int(b.get("w")), as_int(b.get("h"))
        b["w"] = cols if w <= 0 else min(w, cols)
        b["h"] = old_default_rows(b.get("kind")) if h <= 0 else min(h, h_max(cols))
        b["col"] = min(max(as_int(b.get("col")), 1), cols - b["w"] + 1)
        b["row"] = max(as_int(b.get("row")), 1)
        if not fits(out, b, cols):
            b["row"] = used + 1
            b["h"] = min(b["h"], rows_max(cols) - b["row"] + 1)
            if b["h"] < 1:
                continue
        out.append(b)
        used = max(used, b["row"] + b["h"] - 1)
    return out


def convert_doc(doc):
    if not isinstance(doc, dict) or is_empty_doc(doc):
        return None
    cols = old_doc_cols(doc)
    blocks = blocks_of(doc)
    if as_int(doc.get("v")) < DOC_V:
        blocks = flow(blocks)
    out = {}
    pcols = doc.get("pcols")
    if cols == LEGACY_COLS:
        out["cols"] = NEW_COLS
        out["blocks"] = rescaled(settled(blocks, LEGACY_COLS), LEGACY_COLS, NEW_COLS)
    else:
        out["cols"] = cols
        out["blocks"] = [dict(b) for b in blocks]
    if pcols is not None:
        out["pcols"] = pcols
    return out


def convert_slots(slots):
    if slots_empty(slots):
        return None
    out = [convert_doc(s) for s in slots[:PRESETS]]
    out += [None] * (PRESETS - len(out))
    return out


def doc_files(doc):
    ids = []
    for b in blocks_of(doc):
        ids.append(as_int(b.get("file")))
        ids.append(as_int(b.get("bg")))
        items = b.get("items") if isinstance(b.get("items"), list) else []
        ids.extend(as_int(it.get("file")) for it in items if isinstance(it, dict))
    return {i for i in ids if i > 0}


def doc_kinds(doc):
    return [b.get("kind") if isinstance(b.get("kind"), str) else "?" for b in blocks_of(doc)]


def has_content(o):
    return not is_empty_doc(o.get("published")) or not is_empty_doc(o.get("draft")) or not slots_empty(o.get("presets"))


def match_accounts(old, new, trust=frozenset(), maps=None):
    maps = maps or {}
    by_name = {u["name"]: u for u in new}
    by_ident = {}
    for u in new:
        for ident in u.get("idents", []):
            by_ident[tuple(ident)] = u
    matched, unmatched, conflicts, unsure = [], [], [], []
    for o in old:
        o_idents = [tuple(i) for i in o.get("idents", [])]
        via = {by_ident[i]["id"]: by_ident[i] for i in o_idents if i in by_ident}
        named = by_name.get(o["name"])
        if o["name"] in maps:
            target = by_name.get(maps[o["name"]])
            if not target:
                conflicts.append((o["name"], f"mapped to {maps[o['name']]}, no account of that name"))
                continue
            notes = []
            if via and target["id"] not in via:
                notes.append("login says " + ", ".join(sorted(u["name"] for u in via.values())))
            old_providers = {p: uid for p, uid in o_idents}
            clash = sorted(p for p, uid in target.get("idents", []) if p in old_providers and old_providers[p] != uid)
            if clash:
                notes.append(f"different {', '.join(clash)} login")
            matched.append((o, target, ", ".join(["mapped"] + notes)))
            continue
        if len(via) > 1:
            conflicts.append((o["name"], "logins point at different accounts"))
            continue
        if via:
            target = next(iter(via.values()))
            if named and named["id"] != target["id"]:
                conflicts.append((o["name"], f"name is {named['name']}, login is {target['name']}"))
                continue
            matched.append((o, target, "name+login" if named else "login"))
            continue
        if not named:
            unmatched.append(o["name"])
            continue
        old_providers = {p: uid for p, uid in o_idents}
        clash = sorted(p for p, uid in named.get("idents", []) if p in old_providers and old_providers[p] != uid)
        if clash:
            conflicts.append((o["name"], f"same name, different {', '.join(clash)} login"))
            continue
        if o_idents and o["name"] not in trust:
            unsure.append(o["name"])
            continue
        matched.append((o, named, "name, trusted" if o_idents else "name"))
    targets = {}
    final = []
    for m in matched:
        if has_content(m[0]):
            targets.setdefault(m[1]["id"], []).append(m)
        else:
            final.append(m)
    for group in targets.values():
        if len(group) == 1:
            final.append(group[0])
            continue
        for o, n, _ in group:
            conflicts.append((o["name"], f"{n['name']} would also get the old page of {', '.join(g[0]['name'] for g in group if g[0] is not o)}"))
    final.sort(key=lambda m: m[0]["name"])
    return final, sorted(unmatched), sorted(conflicts), sorted(unsure)


def plan(old_accounts, new_users, old_files, live_files, only=None, trust=frozenset(), maps=None):
    maps = maps or {}
    matched, unmatched, conflicts, unsure = match_accounts(old_accounts, new_users, trust, maps)
    known = {o["name"] for o in old_accounts}
    result = {
        "fill": [],
        "done": [],
        "built": [],
        "v1": [],
        "unmatched": unmatched,
        "unsure": unsure,
        "conflicts": list(conflicts),
        "kinds_all": {},
        "kinds_fill": {},
        "maps": [(a, b, "no old page of that name") for a, b in sorted(maps.items()) if a not in known],
    }
    for o in old_accounts:
        for doc in [o.get("published"), o.get("draft")] + (o.get("presets") if isinstance(o.get("presets"), list) else []):
            for k in doc_kinds(doc):
                result["kinds_all"][k] = result["kinds_all"].get(k, 0) + 1
    for o, n, how in matched:
        if only and o["name"] not in only and n["name"] not in only:
            continue
        try:
            published = convert_doc(o.get("published"))
            draft = convert_doc(o.get("draft"))
            presets = convert_slots(o.get("presets"))
        except Halt as e:
            result["conflicts"].append((o["name"], str(e)))
            continue
        if published is None and draft is None and presets is None:
            if o.get("v1"):
                result["v1"].append(o["name"])
            continue
        page_free = is_empty_doc(n.get("published")) and is_empty_doc(n.get("draft"))
        presets_free = slots_empty(n.get("presets"))
        want_page = (published is not None or draft is not None) and page_free
        want_presets = presets is not None and presets_free
        same_page = (published is None or n.get("published") == published) and (draft is None or n.get("draft") == draft)
        same_presets = presets is None or n.get("presets") == presets
        if not want_page and not want_presets:
            (result["done"] if same_page and same_presets else result["built"]).append(o["name"])
            continue
        page_docs = [d for d in (published, draft) if d] if want_page else []
        preset_docs = [d for d in presets if d] if want_presets else []
        docs = page_docs + preset_docs
        page_ids = set().union(*(doc_files(d) for d in page_docs))
        preset_ids = set().union(*(doc_files(d) for d in preset_docs))
        ids = page_ids | preset_ids
        files, missing_rows, clash = [], [], None
        theirs = old_files.get(o["name"], {})
        mine = live_files.get(n["name"], {})
        for fid in sorted(ids):
            f = theirs.get(fid)
            if not f or f["kind"] not in FILE_KINDS:
                missing_rows.append(fid)
                continue
            have = mine.get(fid)
            if have and (have["mime"] != f["mime"] or have["bytes"] != f["bytes"]):
                clash = fid
                break
            files.append(
                {
                    "id": fid,
                    "kind": f["kind"],
                    "mime": f["mime"],
                    "bytes": f["bytes"],
                    "created_at": f["created_at"],
                    "old_key": about_key(o["id"], fid, ext_old(f["kind"], f["mime"])),
                    "new_key": about_key(n["id"], fid, ext_new(f["mime"])),
                    "row": not have,
                    "page": fid in page_ids,
                    "presets": fid in preset_ids,
                }
            )
        if clash is not None:
            result["conflicts"].append((o["name"], f"file {clash} already exists with other contents"))
            continue
        for d in docs:
            for k in doc_kinds(d):
                result["kinds_fill"][k] = result["kinds_fill"].get(k, 0) + 1
        result["fill"].append(
            {
                "old": o["name"],
                "name": n["name"],
                "id": n["id"],
                "how": how,
                "published": published if want_page else None,
                "draft": draft if want_page else None,
                "presets": presets if want_presets else None,
                "files": files,
                "missing_rows": missing_rows,
            }
        )
    why = dict(result["conflicts"])
    hows = {o["name"]: how for o, _, how in matched}
    for a, b in sorted(maps.items()):
        if a not in known:
            continue
        if a in why:
            state = why[a]
        elif any(f["old"] == a for f in result["fill"]):
            state = "fill" + hows.get(a, "mapped")[len("mapped"):]
        elif a in result["done"]:
            state = "already imported"
        elif a in result["built"]:
            state = "already built on the new site, left alone"
        elif a in result["v1"]:
            state = "only a pre-grid v1 page, not imported"
        elif only and a not in only and b not in only:
            state = "not in --only"
        else:
            state = "nothing to import"
        result["maps"].append((a, b, state))
    result["maps"].sort()
    return result


def lit(s):
    return "'" + s.replace("'", "''") + "'"


def jlit(v):
    return "NULL" if v is None else lit(json.dumps(v, separators=(",", ":"), ensure_ascii=False)) + "::jsonb"


EMPTY_DOC = "(CASE WHEN {c} IS NULL OR jsonb_typeof({c}) <> 'object' OR jsonb_typeof({c}->'blocks') IS DISTINCT FROM 'array' THEN true ELSE jsonb_array_length({c}->'blocks') = 0 END)"
EMPTY_SLOTS = "(CASE WHEN {c} IS NULL OR jsonb_typeof({c}) <> 'array' THEN true ELSE NOT EXISTS (SELECT 1 FROM jsonb_array_elements({c}) WITH ORDINALITY s(d, n) WHERE n <= 3 AND jsonb_typeof(d) = 'object' AND jsonb_typeof(d->'blocks') = 'array' AND jsonb_array_length(d->'blocks') > 0) END)"


def apply_sql(fills):
    lines = ["\\set ON_ERROR_STOP on", "BEGIN;"]
    for f in fills:
        who = f"id = {lit(f['id'])}::uuid AND name = {lit(f['name'])}"
        page = f["published"] is not None or f["draft"] is not None
        page_ok = f"({EMPTY_DOC.format(c='about_published')} AND {EMPTY_DOC.format(c='about_draft')})" if page else "false"
        presets_ok = EMPTY_SLOTS.format(c="about_presets") if f["presets"] is not None else "false"
        ctes = [
            f"cur AS (SELECT id, {page_ok} AS page_ok, {presets_ok} AS presets_ok FROM users WHERE {who} FOR UPDATE)",
            "up AS (UPDATE users u SET "
            f"about_published = CASE WHEN cur.page_ok THEN {jlit(f['published'])} ELSE u.about_published END, "
            f"about_draft = CASE WHEN cur.page_ok THEN {jlit(f['draft'])} ELSE u.about_draft END, "
            f"about_presets = CASE WHEN cur.presets_ok THEN {jlit(f['presets'])} ELSE u.about_presets END, "
            "updated_at = now() "
            "FROM cur WHERE u.id = cur.id AND (cur.page_ok OR cur.presets_ok) RETURNING cur.page_ok, cur.presets_ok)",
        ]
        rows = [x for x in f["files"] if x["row"]]
        if rows:
            values = ", ".join(
                f"({x['id']}, {lit(x['kind'])}, {lit(x['mime'])}, {int(x['bytes'])}, {lit(x['created_at'])}::timestamptz, {'true' if x.get('page', True) else 'false'}, {'true' if x.get('presets', False) else 'false'})"
                for x in rows
            )
            ctes.append(
                "files AS (INSERT INTO about_files (name, id, kind, mime, bytes, created_at) "
                f"SELECT {lit(f['name'])}, v.id, v.kind, v.mime, v.bytes, v.created_at FROM (VALUES {values}) v(id, kind, mime, bytes, created_at, for_page, for_presets) "
                "WHERE (v.for_page AND EXISTS (SELECT 1 FROM up WHERE page_ok)) OR (v.for_presets AND EXISTS (SELECT 1 FROM up WHERE presets_ok)) "
                "ON CONFLICT (name, id) DO NOTHING RETURNING 1)"
            )
        else:
            ctes.append("files AS (SELECT 1 WHERE false)")
        lines.append(
            "WITH "
            + ", ".join(ctes)
            + f" SELECT {lit(f['name'])}, (SELECT count(*) FROM up WHERE page_ok), (SELECT count(*) FROM up WHERE presets_ok), (SELECT count(*) FROM files);"
        )
    lines.append("COMMIT;")
    return "\n".join(lines) + "\n"


class Docker:
    def __init__(self, cmd):
        self.cmd = shlex.split(cmd)

    def run(self, args, stdin=None, check=True, capture=True):
        p = subprocess.run(self.cmd + args, input=stdin, stdout=subprocess.PIPE if capture else None, stderr=subprocess.PIPE)
        if check and p.returncode != 0:
            raise Halt(f"{' '.join(args[:3])} failed: {p.stderr.decode(errors='replace').strip()[-2000:]}")
        return p

    def run_file(self, args, path, check=True):
        with open(path, "rb") as fh:
            p = subprocess.run(self.cmd + args, stdin=fh, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        if check and p.returncode != 0:
            raise Halt(f"{' '.join(args[:3])} failed: {p.stderr.decode(errors='replace').strip()[-2000:]}")
        return p


class Pg:
    def __init__(self, docker, container, user, db):
        self.docker, self.container, self.user, self.db = docker, container, user, db

    def psql(self, sql, db=None):
        p = self.docker.run(["exec", "-i", self.container, "psql", "-X", "-q", "-v", "ON_ERROR_STOP=1", "-At", "-U", self.user, "-d", db or self.db], stdin=sql.encode())
        return p.stdout.decode()

    def json(self, sql, db=None):
        out = self.psql(f"SELECT coalesce(({sql}), 'null'::json);", db=db).strip()
        return json.loads(out) if out else None


def old_accounts_sql():
    return """
SELECT json_agg(json_build_object(
  'id', s.id, 'name', s.name,
  'published', to_jsonb(s)->'about_live', 'draft', to_jsonb(s)->'about_draft', 'presets', to_jsonb(s)->'about_presets',
  'v1', CASE WHEN jsonb_typeof(to_jsonb(s)->'about_page'->'blocks') = 'array' THEN jsonb_array_length(to_jsonb(s)->'about_page'->'blocks') > 0 ELSE false END,
  'test', coalesce((to_jsonb(s)->>'is_test')::boolean, false),
  'idents', coalesce((SELECT json_agg(json_build_array(o.provider, o.provider_user_id)) FROM oauth_identities o WHERE o.user_id = s.id), '[]'::json)
) ORDER BY s.name)
FROM streamers s
WHERE coalesce(to_jsonb(s)->'about_live', 'null') <> 'null'
   OR coalesce(to_jsonb(s)->'about_draft', 'null') <> 'null'
   OR coalesce(to_jsonb(s)->'about_presets', 'null') <> 'null'
   OR (jsonb_typeof(to_jsonb(s)->'about_page'->'blocks') = 'array' AND jsonb_array_length(to_jsonb(s)->'about_page'->'blocks') > 0)
"""


def old_accounts_sql_no_oauth():
    return old_accounts_sql().replace(
        "coalesce((SELECT json_agg(json_build_array(o.provider, o.provider_user_id)) FROM oauth_identities o WHERE o.user_id = s.id), '[]'::json)", "'[]'::json"
    )


FILES_SQL = "SELECT json_agg(json_build_object('name', name, 'id', id, 'kind', kind, 'mime', mime, 'bytes', bytes, 'created_at', created_at)) FROM about_files WHERE name = ANY({names})"

NEW_USERS_SQL = """
SELECT json_agg(json_build_object(
  'id', u.id, 'name', u.name, 'published', u.about_published, 'draft', u.about_draft, 'presets', u.about_presets,
  'idents', coalesce((SELECT json_agg(json_build_array(o.provider, o.provider_user_id)) FROM oauth_identities o WHERE o.user_id = u.id), '[]'::json)
))
FROM users u
"""


def files_by_name(rows):
    out = {}
    for r in rows or []:
        out.setdefault(r["name"], {})[int(r["id"])] = r
    return out


def names_array(names):
    return "ARRAY[" + ", ".join(lit(n) for n in names) + "]::text[]" if names else "ARRAY[]::text[]"


class S3:
    def __init__(self, endpoint, bucket, key, secret, region="us-east-1"):
        self.endpoint = endpoint.rstrip("/")
        self.bucket, self.key, self.secret, self.region = bucket, key, secret, region

    def _sign(self, method, path, payload_hash, headers):
        now = datetime.datetime.now(datetime.timezone.utc)
        amz = now.strftime("%Y%m%dT%H%M%SZ")
        day = now.strftime("%Y%m%d")
        host = urllib.parse.urlsplit(self.endpoint).netloc
        headers = dict(headers, host=host, **{"x-amz-date": amz, "x-amz-content-sha256": payload_hash})
        names = sorted(k.lower() for k in headers)
        lower = {k.lower(): str(v).strip() for k, v in headers.items()}
        canonical = "\n".join([method, path, "", "".join(f"{n}:{lower[n]}\n" for n in names), ";".join(names), payload_hash])
        scope = f"{day}/{self.region}/s3/aws4_request"
        to_sign = "\n".join(["AWS4-HMAC-SHA256", amz, scope, hashlib.sha256(canonical.encode()).hexdigest()])
        k = ("AWS4" + self.secret).encode()
        for part in (day, self.region, "s3", "aws4_request"):
            k = hmac.new(k, part.encode(), hashlib.sha256).digest()
        sig = hmac.new(k, to_sign.encode(), hashlib.sha256).hexdigest()
        lower["authorization"] = f"AWS4-HMAC-SHA256 Credential={self.key}/{scope}, SignedHeaders={';'.join(names)}, Signature={sig}"
        lower.pop("host")
        return lower

    def _req(self, method, key, body=b"", headers=None):
        path = "/" + urllib.parse.quote(self.bucket) + ("/" + urllib.parse.quote(key) if key is not None else "")
        payload = hashlib.sha256(body).hexdigest()
        h = self._sign(method, path, payload, headers or {})
        req = urllib.request.Request(self.endpoint + path, data=body if method == "PUT" else None, method=method, headers=h)
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                return r.status, r.read()
        except urllib.error.HTTPError as e:
            return e.code, e.read()

    def exists(self, key):
        status, body = self._req("HEAD", key)
        if status == 200:
            return True
        if status == 404:
            return False
        raise Halt(f"s3 head {key}: {status} {body[:200]!r}")

    def get(self, key):
        status, body = self._req("GET", key)
        if status == 200:
            return body
        if status == 404:
            return None
        raise Halt(f"s3 get {key}: {status} {body[:200]!r}")

    def put(self, key, body, mime):
        status, resp = self._req("PUT", key, body, {"content-type": mime})
        if status not in (200, 201):
            raise Halt(f"s3 put {key}: {status} {resp[:200]!r}")

    def bucket_status(self):
        try:
            status, _ = self._req("HEAD", None)
        except (urllib.error.URLError, ConnectionError, OSError):
            return None
        return status

    def ready(self):
        return self.bucket_status() == 200


def say(*parts):
    print(*parts, flush=True)


def report(p, objects):
    say(f"old pages in the backup: {p['total']}")
    if p.get("maps"):
        say(f"mappings: {len(p['maps'])}")
        for a, b, state in p["maps"]:
            say(f"  {a} -> {b}: {state}")
    say(f"to fill: {len(p['fill'])}")
    for f in p["fill"]:
        bits = [x for x, on in (("page", f["published"] is not None), ("draft", f["draft"] is not None), ("presets", f["presets"] is not None)) if on]
        name = f["name"] if f["old"] == f["name"] else f"{f['old']} -> {f['name']}"
        say(f"  {name} ({f['how']}): {', '.join(bits)}, {len(f['files'])} files")
    say(f"already imported, nothing to do: {len(p['done'])}{(': ' + ', '.join(p['done'])) if p['done'] else ''}")
    say(f"skipped, already built on the new site: {len(p['built'])}{(': ' + ', '.join(p['built'])) if p['built'] else ''}")
    say(f"skipped, no account with that name or login: {len(p['unmatched'])}{(': ' + ', '.join(p['unmatched'])) if p['unmatched'] else ''}")
    say(f"skipped, same name but the old account had a login the new one lacks (--trust to include): {len(p['unsure'])}{(': ' + ', '.join(p['unsure'])) if p['unsure'] else ''}")
    say(f"skipped, unsafe match: {len(p['conflicts'])}")
    for name, why in p["conflicts"]:
        say(f"  {name}: {why}")
    say(f"skipped, test accounts: {len(p['tests'])}{(': ' + ', '.join(p['tests'])) if p['tests'] else ''}")
    say(f"skipped, only a pre-grid v1 page: {len(p['v1'])}{(': ' + ', '.join(p['v1'])) if p['v1'] else ''}")
    missing_rows = [(f["name"], i) for f in p["fill"] for i in f["missing_rows"]]
    if missing_rows:
        say(f"blocks pointing at files with no old row (left as is): {len(missing_rows)}")
    if objects is not None:
        say(f"objects to copy: {objects['copy']}, already there: {objects['there']}, missing in the old bucket: {len(objects['missing'])}")
        for k in objects["missing"]:
            say(f"  missing {k}")
    say("kinds in the backup: " + ", ".join(f"{k} {n}" for k, n in sorted(p["kinds_all"].items())))
    say("kinds being filled: " + ", ".join(f"{k} {n}" for k, n in sorted(p["kinds_fill"].items())))
    retired = sorted(k for k in p["kinds_all"] if k not in CURRENT_KINDS)
    say("kinds the current editor dropped: " + (", ".join(retired) if retired else "none"))


def check_objects(fills, old_s3, live_s3):
    out = {"copy": 0, "there": 0, "missing": []}
    for f in fills:
        for x in f["files"]:
            if live_s3.exists(x["new_key"]):
                x["object"] = "there"
                out["there"] += 1
            elif old_s3.exists(x["old_key"]):
                x["object"] = "copy"
                out["copy"] += 1
            else:
                x["object"] = "missing"
                x["row"] = False
                out["missing"].append(x["old_key"])
    return out


def copy_objects(fills, old_s3, live_s3):
    copied = 0
    for f in fills:
        for x in f["files"]:
            if x.get("object") != "copy":
                continue
            if live_s3.exists(x["new_key"]):
                continue
            body = old_s3.get(x["old_key"])
            if body is None:
                continue
            live_s3.put(x["new_key"], body, x["mime"])
            copied += 1
    return copied


def container_ip(docker, name):
    out = docker.run(["inspect", "-f", "{{range .NetworkSettings.Networks}}{{.IPAddress}} {{end}}", name]).stdout.decode().split()
    if not out:
        raise Halt(f"no ip for container {name}. pass --live-s3")
    return out[0]


def parse_args(argv):
    a = argparse.ArgumentParser(description="bring old about pages from the pre-cutover backup into users that have none yet")
    mode = a.add_mutually_exclusive_group(required=True)
    mode.add_argument("--dry-run", action="store_true", help="print what would be filled, write nothing")
    mode.add_argument("--apply", action="store_true", help="fill empty pages and copy missing files")
    a.add_argument("--dump", required=True, help="the old stream.dump (pg_dump -Fc)")
    a.add_argument("--s3-tar", help="the old s3.tar.gz. without it no files are copied")
    a.add_argument("--docker", default=os.environ.get("ABOUT_IMPORT_DOCKER", "docker"), help='docker command, e.g. "sudo docker"')
    a.add_argument("--db-container", default="database")
    a.add_argument("--db-user", default="nodentity")
    a.add_argument("--db", default="nodentity", help="the live database")
    a.add_argument("--s3-container", default="s3", help="live s3 container, used to find --live-s3")
    a.add_argument("--live-s3", help="live s3 endpoint, default http://<s3 container ip>:8333")
    a.add_argument("--live-bucket", default="nodentity")
    a.add_argument("--live-key", default="nodentity")
    a.add_argument("--live-secret", default="nodentity-s3")
    a.add_argument("--old-bucket", default="stream")
    a.add_argument("--old-key", default="stream")
    a.add_argument("--old-secret", default="stream-s3")
    a.add_argument("--seaweed-image", default="chrislusf/seaweedfs:4.48")
    a.add_argument("--only", help="comma separated names to limit the import to")
    a.add_argument("--keep-tests", action="store_true", help="also import old test streamers")
    a.add_argument("--map", action="append", default=[], metavar="OLD=NEW", help="put the old page OLD on the current account NEW. repeatable")
    a.add_argument("--trust", help="comma separated old names to match by name even though the old account had a login the new one lacks")
    return a.parse_args(argv)


def scratch_name():
    return SCRATCH_PREFIX + datetime.datetime.now().strftime("%Y%m%d%H%M%S") + "_" + secrets.token_hex(3)


def restore_scratch(docker, pg, dump, scratch, created):
    if scratch == pg.db or not scratch.startswith(SCRATCH_PREFIX):
        raise Halt("refusing to restore into anything but a scratch database")
    exists = pg.psql(f"SELECT 1 FROM pg_database WHERE datname = {lit(scratch)};", db="postgres").strip()
    if exists:
        raise Halt(f"{scratch} already exists")
    pg.psql(f'CREATE DATABASE "{scratch}";', db="postgres")
    created.append(scratch)
    args = ["exec", "-i", pg.container, "pg_restore", "--no-owner", "--no-acl", "-U", pg.user, "-d", scratch]
    for t in OLD_TABLES:
        args += ["-t", t]
    docker.run_file(args, dump)


def drop_scratch(pg, scratch):
    if scratch == pg.db or not scratch.startswith(SCRATCH_PREFIX):
        return
    pg.psql(f'DROP DATABASE IF EXISTS "{scratch}" WITH (FORCE);', db="postgres")


def start_old_s3(docker, args, tag, box):
    vol = f"about-import-{tag}"
    name = f"about-import-s3-{tag}"
    box.extend([name, vol])
    docker.run(["volume", "create", vol])
    docker.run_file(["run", "--rm", "-i", "-v", f"{vol}:/data", "--entrypoint", "tar", args.seaweed_image, "-xzf", "-", "-C", "/data"], args.s3_tar)
    docker.run(
        [
            "run", "-d", "--name", name, "-p", "127.0.0.1::8333", "-v", f"{vol}:/data",
            "-e", f"AWS_ACCESS_KEY_ID={args.old_key}", "-e", f"AWS_SECRET_ACCESS_KEY={args.old_secret}",
            "--entrypoint", "weed", args.seaweed_image, "mini", "-dir=/data",
        ]
    )
    port = docker.run(["port", name, "8333/tcp"]).stdout.decode().split("\n")[0].rsplit(":", 1)[-1].strip()
    s3 = S3(f"http://127.0.0.1:{port}", args.old_bucket, args.old_key, args.old_secret)
    for _ in range(180):
        if s3.ready():
            return s3
        time.sleep(1)
    raise Halt("the old s3 did not come up")


def stop_old_s3(docker, name, vol):
    docker.run(["rm", "-f", name], check=False)
    docker.run(["volume", "rm", "-f", vol], check=False)


def parse_maps(raw):
    maps = {}
    for item in raw:
        old, sep, new = item.partition("=")
        old, new = old.strip().lower(), new.strip().lower()
        if not sep or not old or not new:
            raise Halt(f"--map {item!r}: use old=new")
        if old in maps and maps[old] != new:
            raise Halt(f"--map {old} is given twice")
        maps[old] = new
    return maps


def build_plan(pg, scratch, only, keep_tests, trust, maps):
    has_oauth = pg.psql("SELECT to_regclass('public.oauth_identities') IS NOT NULL;", db=scratch).strip() == "t"
    old = pg.json(old_accounts_sql() if has_oauth else old_accounts_sql_no_oauth(), db=scratch) or []
    tests = sorted(o["name"] for o in old if o.get("test"))
    if not keep_tests:
        old = [o for o in old if not o.get("test")]
    new = pg.json(NEW_USERS_SQL) or []
    names = sorted({o["name"] for o in old} | {u["name"] for u in new})
    old_files = files_by_name(pg.json(FILES_SQL.format(names=names_array([o["name"] for o in old])), db=scratch))
    live_files = files_by_name(pg.json(FILES_SQL.format(names=names_array(names))))
    p = plan(old, new, old_files, live_files, only=only, trust=trust, maps=maps)
    p["total"] = sum(1 for o in old if o.get("v1") or not is_empty_doc(o.get("published")) or not is_empty_doc(o.get("draft")) or not slots_empty(o.get("presets")))
    p["tests"] = tests if not keep_tests else []
    p["maps"] = [(a, b, "test account, --keep-tests to include" if a in p["tests"] and state == "no old page of that name" else state) for a, b, state in p["maps"]]
    return p


def main(argv=None):
    args = parse_args(argv)
    if not os.path.isfile(args.dump):
        raise Halt(f"no dump at {args.dump}")
    if args.apply and not args.s3_tar:
        raise Halt("--apply needs --s3-tar so the pictures come along")
    if args.s3_tar and not os.path.isfile(args.s3_tar):
        raise Halt(f"no s3 tar at {args.s3_tar}")
    docker = Docker(args.docker)
    pg = Pg(docker, args.db_container, args.db_user, args.db)
    only = {n.strip().lower() for n in args.only.split(",") if n.strip()} if args.only else None
    scratch = scratch_name()
    tag = scratch[len(SCRATCH_PREFIX):].replace("_", "-")
    s3_box = []
    created = []
    trust = frozenset(n.strip().lower() for n in (args.trust or "").split(",") if n.strip())
    maps = parse_maps(args.map)

    def stop(signum, _frame):
        raise Halt(f"stopped by signal {signum}")

    for sig in (signal.SIGTERM, signal.SIGHUP):
        signal.signal(sig, stop)
    say(f"scratch database: {scratch}")
    try:
        restore_scratch(docker, pg, args.dump, scratch, created)
        p = build_plan(pg, scratch, only, args.keep_tests, trust, maps)
        objects = None
        if args.s3_tar and p["fill"]:
            old_s3 = start_old_s3(docker, args, tag, s3_box)
            live_url = args.live_s3 or f"http://{container_ip(docker, args.s3_container)}:8333"
            live_s3 = S3(live_url, args.live_bucket, args.live_key, args.live_secret)
            if not live_s3.ready():
                raise Halt(f"cannot reach the live bucket {args.live_bucket} at {live_url}")
            objects = check_objects(p["fill"], old_s3, live_s3)
        elif not args.s3_tar:
            say("no --s3-tar: files are not checked or copied")
        say("")
        say("dry run" if args.dry_run else "apply")
        report(p, objects)
        if args.dry_run:
            say("")
            say("dry run: nothing written")
            return 0
        if not p["fill"]:
            say("")
            say("nothing to fill")
            return 0
        if objects is not None:
            copied = copy_objects(p["fill"], old_s3, live_s3)
            say(f"objects copied: {copied}")
        out = pg.psql(apply_sql(p["fill"]))
        pages = presets = rows = 0
        for line in out.strip().splitlines():
            parts = line.split("|")
            if len(parts) != 4:
                continue
            name, a, b, c = parts[0], int(parts[1]), int(parts[2]), int(parts[3])
            pages, presets, rows = pages + a, presets + b, rows + c
            if a == 0 and b == 0:
                say(f"  {name}: changed on the site meanwhile, left alone")
        say(f"filled pages: {pages}, presets: {presets}, file rows: {rows}")
        return 0
    finally:
        for sig in (signal.SIGTERM, signal.SIGHUP):
            signal.signal(sig, signal.SIG_IGN)
        if s3_box:
            stop_old_s3(docker, *s3_box)
        if created:
            try:
                drop_scratch(pg, scratch)
                say(f"dropped {scratch}")
            except Halt as e:
                print(f"about-import: could not drop {scratch}: {e}", file=sys.stderr)


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Halt as e:
        print(f"about-import: {e}", file=sys.stderr)
        sys.exit(1)
