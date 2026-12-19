#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
D="${DOCKER:-docker}"
PG_IMAGE="${PG_IMAGE:-postgres:17-alpine}"
WEED_IMAGE="${WEED_IMAGE:-chrislusf/seaweedfs:4.48}"
TAG="about-e2e-$$"
WORK="$(mktemp -d)"

OLD_EVE=11111111-0000-0000-0000-000000000001
OLD_CAROLINE=11111111-0000-0000-0000-000000000002
OLD_BOB=11111111-0000-0000-0000-000000000003
OLD_DAVE=11111111-0000-0000-0000-000000000004
OLD_GHOST=11111111-0000-0000-0000-000000000005
OLD_FRANK=11111111-0000-0000-0000-000000000006
OLD_DUMMY=11111111-0000-0000-0000-000000000007
OLD_V1=11111111-0000-0000-0000-000000000008
OLD_ALEX=11111111-0000-0000-0000-000000000009
OLD_LOST=11111111-0000-0000-0000-000000000010
NEW_EVE=22222222-0000-0000-0000-000000000001
NEW_CAROL=22222222-0000-0000-0000-000000000002
NEW_BOB=22222222-0000-0000-0000-000000000003
NEW_DAVE=22222222-0000-0000-0000-000000000004
NEW_FRANK=22222222-0000-0000-0000-000000000006
NEW_V1=22222222-0000-0000-0000-000000000008
NEW_ALEX=22222222-0000-0000-0000-000000000009
NEW_FOUND=22222222-0000-0000-0000-000000000010

cleanup() {
  $D rm -f "$TAG-db" "$TAG-old-s3" "$TAG-live-s3" >/dev/null 2>&1 || true
  $D volume rm -f "$TAG-old" >/dev/null 2>&1 || true
  rm -rf "$WORK"
}
trap cleanup EXIT

fail() { printf 'FAIL: %s\n' "$*" >&2; exit 1; }
ok() { printf 'ok: %s\n' "$*"; }

psql_in() { $D exec -i "$TAG-db" psql -X -q -v ON_ERROR_STOP=1 -At -U nodentity -d "$1"; }

s3() {
  python3 -I - "$ROOT/scripts" "$@" <<'PY'
import sys
sys.path.insert(0, sys.argv[1])
import about_import as ai
_, _, url, bucket, key, secret, op, *rest = sys.argv
s = ai.S3(url, bucket, key, secret)
if op == "up":
    sys.exit(0 if s.bucket_status() is not None else 1)
if op == "mkbucket":
    status, body = s._req("PUT", None)
    sys.exit(0 if status in (200, 409) else f"mkbucket {status} {body!r}")
if op == "put":
    s.put(rest[0], rest[1].encode(), rest[2])
if op == "get":
    body = s.get(rest[0])
    print("<none>" if body is None else body.decode())
if op == "count":
    print(sum(1 for k in rest if s.exists(k)))
PY
}

wait_s3() {
  for _ in $(seq 1 120); do
    s3 "$1" "$2" "$3" "$4" up && return 0
    sleep 1
  done
  fail "s3 at $1 did not come up"
}

port_of() { $D port "$1" 8333/tcp | head -1 | sed 's/.*://'; }

$D run -d --name "$TAG-db" -e POSTGRES_USER=nodentity -e POSTGRES_DB=nodentity -e POSTGRES_HOST_AUTH_METHOD=trust "$PG_IMAGE" >/dev/null
for _ in $(seq 1 60); do
  $D exec "$TAG-db" pg_isready -U nodentity -d nodentity >/dev/null 2>&1 && psql_in nodentity <<<'SELECT 1' >/dev/null 2>&1 && break
  sleep 1
done
psql_in nodentity < "$ROOT/api/migrations/0001-baseline.sql" >/dev/null
ok "live schema from the baseline"

psql_in postgres <<<'CREATE DATABASE stream;'
psql_in stream <<SQL
CREATE TABLE streamers (
    name text NOT NULL PRIMARY KEY,
    password_hash text,
    created_at timestamptz DEFAULT now() NOT NULL,
    id uuid DEFAULT gen_random_uuid() NOT NULL UNIQUE,
    socials jsonb DEFAULT '{"size": "medium", "links": [], "layout": "row"}'::jsonb NOT NULL,
    about_page jsonb DEFAULT '{"blocks": []}'::jsonb NOT NULL,
    is_test boolean NOT NULL DEFAULT false,
    about_draft jsonb,
    about_live jsonb,
    about_presets jsonb
);
CREATE TABLE about_files (
    name text NOT NULL,
    id bigint NOT NULL,
    kind text NOT NULL,
    mime text NOT NULL,
    bytes integer NOT NULL,
    created_at timestamptz DEFAULT now() NOT NULL,
    PRIMARY KEY (name, id)
);
CREATE TABLE oauth_identities (
    user_id uuid NOT NULL REFERENCES streamers(id) ON DELETE CASCADE,
    provider text NOT NULL,
    provider_user_id text NOT NULL,
    email text,
    created_at timestamptz DEFAULT now() NOT NULL,
    UNIQUE (provider, provider_user_id)
);
CREATE TABLE sessions (id bigint);
INSERT INTO streamers (name, id, is_test, about_live, about_draft, about_presets, about_page) VALUES
  ('eve', '$OLD_EVE', false,
   '{"v":3,"cols":16,"pcols":2,"blocks":[
      {"id":"h1","kind":"heading","col":1,"row":1,"w":16,"h":2,"title":"eve''s page"},
      {"id":"i1","kind":"image","col":1,"row":3,"w":4,"h":3,"file":101},
      {"id":"c1","kind":"clip","col":5,"row":3,"w":4,"h":3,"file":102},
      {"id":"s1","kind":"sound","col":9,"row":3,"w":4,"h":1,"file":103},
      {"id":"g1","kind":"gallery","col":1,"row":6,"w":8,"h":3,"items":[{"file":104,"label":"a","href":""}]},
      {"id":"d1","kind":"schedule","col":9,"row":6,"w":4,"h":3,"days":["mon 8pm","","","","","",""]},
      {"id":"st","kind":"stats","col":13,"row":6,"w":4,"h":1,"socials":true},
      {"id":"x1","kind":"image","col":13,"row":3,"w":4,"h":3,"file":105}]}',
   '{"v":3,"cols":16,"blocks":[{"id":"t1","kind":"text","col":1,"row":1,"w":8,"h":2,"md":"draft"}]}',
   '[{"v":3,"cols":8,"blocks":[{"id":"p1","kind":"quote","col":1,"row":1,"w":8,"h":2,"md":"q"}]},null,null]',
   '{"blocks":[]}'),
  ('caroline', '$OLD_CAROLINE', false,
   '{"v":3,"cols":10,"blocks":[{"id":"a","kind":"text","col":1,"row":1,"w":10,"h":2,"md":"hi"},{"id":"b","kind":"image","col":6,"row":3,"w":5,"h":3,"file":201}]}',
   NULL, NULL, '{"blocks":[]}'),
  ('bob', '$OLD_BOB', false, '{"v":3,"cols":16,"blocks":[{"id":"a","kind":"text","col":1,"row":1,"w":4,"h":2,"md":"old bob"}]}', NULL, NULL, '{"blocks":[]}'),
  ('dave', '$OLD_DAVE', false, '{"v":3,"cols":16,"blocks":[{"id":"a","kind":"text","col":1,"row":1,"w":4,"h":2,"md":"old dave"}]}', NULL, NULL, '{"blocks":[]}'),
  ('ghost', '$OLD_GHOST', false, '{"v":3,"cols":16,"blocks":[{"id":"a","kind":"text","col":1,"row":1,"w":4,"h":2,"md":"boo"}]}', NULL, NULL, '{"blocks":[]}'),
  ('frank', '$OLD_FRANK', false, '{"v":3,"cols":16,"blocks":[{"id":"a","kind":"image","col":1,"row":1,"w":4,"h":3,"file":301}]}', NULL, NULL, '{"blocks":[]}'),
  ('dummy-1', '$OLD_DUMMY', true, '{"v":3,"cols":16,"blocks":[{"id":"a","kind":"text","col":1,"row":1,"w":4,"h":2,"md":"t"}]}', NULL, NULL, '{"blocks":[]}'),
  ('oldv1', '$OLD_V1', false, NULL, NULL, NULL, '{"blocks":[{"type":"text","id":5,"x":0,"y":0,"z":1,"w":100,"h":40}]}'),
  ('alex', '$OLD_ALEX', false, '{"v":3,"cols":16,"blocks":[{"id":"a","kind":"text","col":1,"row":1,"w":4,"h":2,"md":"old alex"}]}', NULL, NULL, '{"blocks":[]}'),
  ('lostpic', '$OLD_LOST', false, '{"v":3,"cols":16,"blocks":[{"id":"a","kind":"image","col":1,"row":1,"w":4,"h":3,"file":401}]}', NULL, NULL, '{"blocks":[]}'),
  ('nopage', gen_random_uuid(), false, NULL, NULL, NULL, '{"blocks":[]}');
INSERT INTO about_files (name, id, kind, mime, bytes) VALUES
  ('eve', 101, 'image', 'image/webp', 9), ('eve', 102, 'video', 'video/mp4', 9), ('eve', 103, 'sound', 'audio/mpeg', 9),
  ('eve', 104, 'image', 'image/png', 9), ('eve', 105, 'image', 'image/webp', 9), ('eve', 999, 'image', 'image/webp', 9),
  ('caroline', 201, 'image', 'image/jpeg', 9), ('frank', 301, 'image', 'image/webp', 9), ('lostpic', 401, 'image', 'image/webp', 9), ('oldv1', 5, 'text', 'text/plain', 3);
INSERT INTO oauth_identities (user_id, provider, provider_user_id) VALUES
  ('$OLD_EVE', 'github', '1'), ('$OLD_CAROLINE', 'google', '7'), ('$OLD_DAVE', 'github', '4'), ('$OLD_ALEX', 'discord', '9');
SQL
$D exec "$TAG-db" pg_dump -U nodentity -Fc stream > "$WORK/stream.dump"
psql_in postgres <<<'DROP DATABASE stream;'
ok "fixture dump $(wc -c < "$WORK/stream.dump" | tr -d ' ') bytes"

$D volume create "$TAG-old" >/dev/null
$D run -d --name "$TAG-old-s3" -p 127.0.0.1::8333 -v "$TAG-old:/data" -e AWS_ACCESS_KEY_ID=stream -e AWS_SECRET_ACCESS_KEY=stream-s3 --entrypoint weed "$WEED_IMAGE" mini -dir=/data >/dev/null
OLD_URL="http://127.0.0.1:$(port_of "$TAG-old-s3")"
OLD=("$OLD_URL" stream stream stream-s3)
wait_s3 "$OLD_URL" stream stream stream-s3
s3 "${OLD[@]}" mkbucket
s3 "${OLD[@]}" put "about/$OLD_EVE/101.webp" eve-101 image/webp
s3 "${OLD[@]}" put "about/$OLD_EVE/102.mp4" eve-102 video/mp4
s3 "${OLD[@]}" put "about/$OLD_EVE/103.mp3" eve-103 audio/mpeg
s3 "${OLD[@]}" put "about/$OLD_EVE/104.png" eve-104 image/png
s3 "${OLD[@]}" put "about/$OLD_CAROLINE/201.jpg" caro-201 image/jpeg
s3 "${OLD[@]}" put "about/$OLD_FRANK/301.webp" frank-301 image/webp
s3 "${OLD[@]}" put "about/$OLD_LOST/401.webp" lost-401 image/webp
[ "$(s3 "${OLD[@]}" get "about/$OLD_EVE/101.webp")" = eve-101 ] || fail "old s3 fixture"
$D stop "$TAG-old-s3" >/dev/null
$D run --rm -v "$TAG-old:/data" --entrypoint tar "$WEED_IMAGE" -czf - -C /data . > "$WORK/s3.tar.gz"
$D rm -f "$TAG-old-s3" >/dev/null
$D volume rm -f "$TAG-old" >/dev/null
ok "fixture s3 tar $(wc -c < "$WORK/s3.tar.gz" | tr -d ' ') bytes"

$D run -d --name "$TAG-live-s3" -p 127.0.0.1::8333 -e AWS_ACCESS_KEY_ID=nodentity -e AWS_SECRET_ACCESS_KEY=nodentity-s3 --entrypoint weed "$WEED_IMAGE" mini -dir=/data >/dev/null
LIVE_URL="http://127.0.0.1:$(port_of "$TAG-live-s3")"
LIVE=("$LIVE_URL" nodentity nodentity nodentity-s3)
wait_s3 "$LIVE_URL" nodentity nodentity nodentity-s3
s3 "${LIVE[@]}" mkbucket
s3 "${LIVE[@]}" put "about/$NEW_FRANK/301.webp" frank-live image/webp

psql_in nodentity <<SQL
INSERT INTO users (name, id, about_published, about_draft) VALUES
  ('eve', '$NEW_EVE', '{"cols":16,"blocks":[]}', NULL),
  ('carol', '$NEW_CAROL', NULL, NULL),
  ('bob', '$NEW_BOB', NULL, '{"cols":16,"blocks":[{"id":"n","kind":"text","col":1,"row":1,"w":4,"h":2,"md":"new bob"}]}'),
  ('dave', '$NEW_DAVE', NULL, NULL),
  ('frank', '$NEW_FRANK', NULL, NULL),
  ('oldv1', '$NEW_V1', NULL, NULL),
  ('alex', '$NEW_ALEX', NULL, NULL),
  ('ghostly', gen_random_uuid(), NULL, NULL),
  ('found', '$NEW_FOUND', NULL, NULL),
  ('dummy-1', gen_random_uuid(), NULL, NULL);
INSERT INTO oauth_identities (user_id, provider, provider_user_id) VALUES
  ('$NEW_EVE', 'github', '1'), ('$NEW_CAROL', 'google', '7'), ('$NEW_DAVE', 'github', '5');
SQL

snapshot() {
  psql_in nodentity <<<"SELECT name, about_published, about_draft, about_presets FROM users ORDER BY name; SELECT name, id, kind, mime, bytes FROM about_files ORDER BY name, id;"
}
KEYS=("about/$NEW_EVE/101.webp" "about/$NEW_EVE/102.mp4" "about/$NEW_EVE/103.bin" "about/$NEW_EVE/104.png" "about/$NEW_CAROL/201.jpg" "about/$NEW_FRANK/301.webp")

leftovers() {
  [ -z "$(psql_in postgres <<<"SELECT datname FROM pg_database WHERE datname LIKE 'about_import_%';")" ] || fail "scratch database left behind"
  [ -z "$($D ps -a --filter name=about-import-s3- -q)" ] || fail "old s3 container left behind"
  [ -z "$($D volume ls -q --filter name=about-import-)" ] || fail "old s3 volume left behind"
}

run() {
  python3 -I "$ROOT/scripts/about_import.py" "$@" --dump "$WORK/stream.dump" --s3-tar "$WORK/s3.tar.gz" \
    --docker "$D" --db-container "$TAG-db" --live-s3 "$LIVE_URL" --seaweed-image "$WEED_IMAGE"
}

before="$(snapshot)"
dry="$(run --dry-run)"
printf '%s\n' "$dry"
[ "$(snapshot)" = "$before" ] || fail "dry run wrote to the database"
[ "$(s3 "${LIVE[@]}" count "${KEYS[@]}")" = 1 ] || fail "dry run wrote to the bucket"
grep -q '^to fill: 3$' <<<"$dry" || fail "dry run should fill 3"
grep -q '  eve (name+login): page, draft, presets, 5 files' <<<"$dry" || fail "eve plan"
grep -q '  caroline -> carol (login): page, 1 files' <<<"$dry" || fail "rename by login"
grep -q '  frank (name): page, 1 files' <<<"$dry" || fail "frank plan"
grep -q 'already built on the new site: 1: bob' <<<"$dry" || fail "bob kept"
grep -q 'no account with that name or login: 2: ghost, lostpic' <<<"$dry" || fail "ghost listed"
grep -q 'dave: same name, different github login' <<<"$dry" || fail "dave unsafe"
grep -q 'test accounts: 1: dummy-1' <<<"$dry" || fail "test skipped"
grep -q 'the old account had a login the new one lacks (--trust to include): 1: alex' <<<"$dry" || fail "alex needs trust"
grep -q 'pre-grid v1 page: 1: oldv1' <<<"$dry" || fail "v1 listed"
grep -q 'objects to copy: 5, already there: 1, missing in the old bucket: 1' <<<"$dry" || fail "objects counted"
grep -q 'kinds the current editor dropped: clip, gallery, quote, schedule, sound, stats' <<<"$dry" || fail "kinds"
grep -q 'dry run: nothing written' <<<"$dry" || fail "dry run line"
leftovers
ok "dry run writes nothing and cleans up"

out="$(run --apply)"
printf '%s\n' "$out"
grep -q 'objects copied: 5' <<<"$out" || fail "objects copied"
grep -q 'filled pages: 3, presets: 1, file rows: 6' <<<"$out" || fail "filled counts"
leftovers

[ "$(psql_in nodentity <<<"SELECT about_published->'blocks'->0->>'title' FROM users WHERE name = 'eve'")" = "eve's page" ] || fail "eve page"
[ "$(psql_in nodentity <<<"SELECT jsonb_array_length(about_published->'blocks') FROM users WHERE name = 'eve'")" = 8 ] || fail "eve keeps every block"
[ "$(psql_in nodentity <<<"SELECT about_published->'blocks'->5->'days'->>0 FROM users WHERE name = 'eve'")" = "mon 8pm" ] || fail "schedule data kept"
[ "$(psql_in nodentity <<<"SELECT about_draft->'blocks'->0->>'md' FROM users WHERE name = 'eve'")" = draft ] || fail "eve draft"
[ "$(psql_in nodentity <<<"SELECT about_presets->0->>'cols' FROM users WHERE name = 'eve'")" = 8 ] || fail "eve presets"
[ "$(psql_in nodentity <<<"SELECT string_agg(id::text, ',' ORDER BY id) FROM about_files WHERE name = 'eve'")" = "101,102,103,104" ] || fail "eve file rows"
[ "$(psql_in nodentity <<<"SELECT about_published->>'cols' || ' ' || (about_published->'blocks'->1->>'col') || ' ' || (about_published->'blocks'->1->>'w') FROM users WHERE name = 'carol'")" = "16 9 8" ] || fail "carol rescaled"
[ "$(psql_in nodentity <<<"SELECT about_draft->'blocks'->0->>'md' FROM users WHERE name = 'bob'")" = "new bob" ] || fail "bob untouched"
[ "$(psql_in nodentity <<<"SELECT about_published IS NULL FROM users WHERE name = 'bob'")" = t ] || fail "bob published untouched"
[ "$(psql_in nodentity <<<"SELECT count(*) FROM users WHERE name IN ('dave','oldv1','dummy-1','alex') AND about_published IS NOT NULL")" = 0 ] || fail "skipped users untouched"
[ "$(s3 "${LIVE[@]}" get "about/$NEW_EVE/103.bin")" = eve-103 ] || fail "sound copied"
[ "$(s3 "${LIVE[@]}" get "about/$NEW_CAROL/201.jpg")" = caro-201 ] || fail "carol picture"
[ "$(s3 "${LIVE[@]}" get "about/$NEW_FRANK/301.webp")" = frank-live ] || fail "existing object replaced"
ok "apply fills only empty pages, never replaces an object"

after="$(snapshot)"
again="$(run --apply)"
printf '%s\n' "$again"
grep -q 'already imported, nothing to do: 3' <<<"$again" || fail "second run should see 3 done"
grep -q 'nothing to fill' <<<"$again" || fail "second run should fill nothing"
[ "$(snapshot)" = "$after" ] || fail "second run changed the database"
leftovers
ok "second apply changes nothing"

psql_in nodentity <<<"UPDATE users SET about_published = NULL, about_draft = NULL WHERE name = 'frank';" >/dev/null
psql_in nodentity <<<"UPDATE users SET about_draft = '{\"cols\":16,\"blocks\":[{\"id\":\"z\",\"kind\":\"text\",\"col\":1,\"row\":1,\"w\":1,\"h\":1}]}' WHERE name = 'carol';" >/dev/null
again="$(run --apply --only frank,carol)"
printf '%s\n' "$again"
grep -q 'filled pages: 1, presets: 0, file rows: 0' <<<"$again" || fail "only and refill"
grep -q 'already imported, nothing to do: 1: caroline' <<<"$again" || fail "--only should pick carol by her new name"
[ "$(psql_in nodentity <<<"SELECT about_draft->'blocks'->0->>'id' FROM users WHERE name = 'carol'")" = z ] || fail "carol draft kept"
leftovers
ok "--only and a user who built meanwhile"

again="$(run --apply --only alex --trust alex)"
printf '%s\n' "$again"
grep -q '  alex (name, trusted): page, 0 files' <<<"$again" || fail "alex with --trust"
[ "$(psql_in nodentity <<<"SELECT about_published->'blocks'->0->>'md' FROM users WHERE name = 'alex'")" = "old alex" ] || fail "alex filled"
leftovers
ok "--trust takes a name-only match"

mapped="$(run --dry-run --map ghost=ghostly --map nope=eve)"
printf '%s\n' "$mapped"
grep -q '  ghost -> ghostly: fill' <<<"$mapped" || fail "mapping shown in the dry run"
grep -q '  nope -> eve: no old page of that name' <<<"$mapped" || fail "bad mapping shown"
grep -q '  ghost -> ghostly (mapped): page, 0 files' <<<"$mapped" || fail "mapped fill line"
[ "$(psql_in nodentity <<<"SELECT about_published IS NULL FROM users WHERE name = 'ghostly'")" = t ] || fail "dry run mapping wrote"
leftovers
mapped="$(run --apply --map ghost=ghostly --map lostpic=found)"
printf '%s\n' "$mapped"
grep -q '  lostpic -> found (mapped): page, 1 files' <<<"$mapped" || fail "mapped page with a file"
grep -q 'filled pages: 2, presets: 0, file rows: 1' <<<"$mapped" || fail "mapped apply"
[ "$(psql_in nodentity <<<"SELECT name || ' ' || id FROM about_files WHERE id = 401")" = "found 401" ] || fail "mapped file row under the new name"
[ "$(s3 "${LIVE[@]}" get "about/$NEW_FOUND/401.webp")" = lost-401 ] || fail "mapped file under the new id"
[ "$(psql_in nodentity <<<"SELECT about_published->'blocks'->0->>'md' FROM users WHERE name = 'ghostly'")" = boo ] || fail "ghostly filled"
mapped="$(run --apply --map ghost=ghostly --map frank=eve)"
printf '%s\n' "$mapped"
grep -q '  ghost -> ghostly: already imported' <<<"$mapped" || fail "mapping second run"
grep -q '  frank -> eve: eve would also get the old page of eve' <<<"$mapped" || fail "mapping onto a taken account"
grep -q 'nothing to fill' <<<"$mapped" || fail "mapping second run writes nothing"
leftovers
ok "--map puts an old page on a renamed account, same rules"

raced="$(python3 -I - "$ROOT/scripts" "$NEW_BOB" <<'PY' | psql_in nodentity
import sys
sys.path.insert(0, sys.argv[1])
import about_import as ai
page = {"cols": 16, "blocks": [{"id": "a", "kind": "text", "col": 1, "row": 1, "w": 1, "h": 1}]}
print(ai.apply_sql([{"name": "bob", "id": sys.argv[2], "published": page, "draft": None, "presets": None, "files": [{"id": 77, "kind": "image", "mime": "image/webp", "bytes": 1, "created_at": "2026-12-01", "row": True}]}]))
PY
)"
[ "$raced" = "bob|0|0|0" ] || fail "guard let a write through: $raced"
[ "$(psql_in nodentity <<<"SELECT about_draft->'blocks'->0->>'md' FROM users WHERE name = 'bob'")" = "new bob" ] || fail "bob changed by the guard check"
[ "$(psql_in nodentity <<<"SELECT count(*) FROM about_files WHERE name = 'bob'")" = 0 ] || fail "file row written for a guarded user"
ok "the write guard holds when a page was built after planning"

printf 'all about-import checks passed\n'
