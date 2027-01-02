#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
FLOW="${FLOW:-$ROOT/.github/workflows/images.yml}"
LIST="${LIST:-$ROOT/image-paths}"
STEP_BASH="${STEP_BASH:-$(command -v bash)}"
PASS=0
FAIL=0
D="$(mktemp -d)"
trap 'rm -rf "${D:?}"' EXIT

if [ "$("$STEP_BASH" -c 'echo "${BASH_VERSINFO[0]}"')" -lt 4 ]; then
  echo "the workflow step needs bash 4 or newer: set STEP_BASH to one"
  exit 1
fi

ok() { PASS=$((PASS + 1)); printf '  ok   %s\n' "$1"; }
bad() { FAIL=$((FAIL + 1)); printf '  FAIL %s\n' "$1"; }
is_eq() { if [ "$2" = "$3" ]; then ok "$1"; else bad "$1 (got '$2', want '$3')"; fi; }

ruby -ryaml -e '
  flow = YAML.parse_file(ARGV[0]).to_ruby
  on = flow["on"] || flow[true]
  File.write("#{ARGV[1]}/filter", on.dig("push", "paths").join("\n") + "\n")
  %w[rust pages].each do |job|
    step = flow.dig("jobs", job, "steps").find { |s| s["id"] == "meta" } or abort "no meta step in #{job}"
    File.write("#{ARGV[1]}/#{job}.sh", step["run"])
  end
  build = flow.dig("jobs", "pages", "steps").find { |s| s["name"] == "build the pages" } or abort "no pages build"
  line = build["run"].to_s.gsub(/\\\n/, " ").lines.grep(/docker buildx build /).first.to_s
  File.write("#{ARGV[1]}/context", [line[/ ([^ ;]+)(?:; then .*)?\n?\z/, 1], line[/--file (\S+)/, 1]].join(" "))
' "$FLOW" "$D"

starts() {
  printf '%s\n' "$@" | ruby -e '
    filter = File.readlines(ARGV[0], chomp: true)
    hit = $stdin.each_line(chomp: true).any? do |path|
      filter.reduce(false) do |on, line|
        glob = line.delete_prefix("!")
        File.fnmatch?(glob.sub(/\*\*\z/, "**/*"), path, File::FNM_PATHNAME | File::FNM_DOTMATCH) ? !line.start_with?("!") : on
      end
    end
    puts hit ? "yes" : "no"
  ' "$D/filter"
}

mkdir -p "$D/bin" "$D/repo/scripts/fleet"
printf '#!/bin/sh\nexit 0\n' > "$D/bin/docker"
chmod +x "$D/bin/docker"
sed '$d' "$ROOT/scripts/deploy.sh" > "$D/deploy.sh"
sed -n '/^PATHSPECS=()/,/^fi$/p' "$ROOT/scripts/ship.sh" > "$D/ship.sh"
grep -q '^BUILD=' "$D/ship.sh" || { echo "ship.sh does not name its build the way this test reads"; exit 1; }
cp "$ROOT/scripts/fleet/node.py" "$D/repo/scripts/fleet/node.py"
cp "$LIST" "$D/repo/image-paths"

g() { git -C "$D/repo" -c user.name=t -c user.email=t@t -c commit.gpgsign=false "$@"; }
merge() {
  local path
  for path in "$@"; do
    mkdir -p "$D/repo/$(dirname "$path")"
    echo "$RANDOM $path" >> "$D/repo/$path"
  done
  g add -A
  g commit -q -m "$*"
}
head_now() { g rev-parse --short=7 HEAD; }

g init -q -b main
g config core.abbrev 7
merge api/src/main.rs voice/src/main.rs frontend/src/main.tsx frontend/tests/a.test.ts frontend/Caddyfile Cargo.toml Cargo.lock .dockerignore .github/workflows/images.yml docs/a.md
g tag v900

deploy_tag() { ( cd "$D/repo"; set +eu; . "$D/deploy.sh"; image_commit ); }
deploy_dirty() { ( cd "$D/repo"; set +eu; . "$D/deploy.sh"; if images_dirty; then echo yes; else echo no; fi ); }
ship_tag() { ( cd "$D/repo"; die() { echo "$1"; exit 1; }; . "$D/ship.sh"; echo "$BUILD" ); }
node_tag() { python3 -I -B -c '
import importlib.util, sys
sys.path.insert(0, sys.argv[2])
spec = importlib.util.spec_from_file_location("node", sys.argv[1])
node = importlib.util.module_from_spec(spec)
spec.loader.exec_module(node)
print(node.image_commit())
' "$D/repo/scripts/fleet/node.py" "$ROOT/scripts/fleet"; }
job() {
  : > "$D/out"
  ( cd "$D/repo"; PATH="$D/bin:$PATH" GITHUB_REPOSITORY_OWNER=O GITHUB_OUTPUT="$D/out" "$STEP_BASH" "$D/$1.sh" ) > "$D/log" 2>&1 || { cat "$D/log"; return 1; }
}
said() { sed -n "s/^$1=//p" "$D/out"; }

after() {
  local what="$1" run="$2" tag="$3" api="$4" voice="$5" pages="$6" name; shift 6
  merge "$@"
  [ "$tag" != new ] || tag="$(head_now)"
  is_eq "$what: starts a build" "$(starts "$@")" "$run"
  for name in deploy ship node; do
    is_eq "$what: $name takes the right images" "$("${name}_tag")" "$tag"
  done
  for name in rust pages; do
    job "$name"
    is_eq "$what: the $name job names the same images" "$(said tag)" "$tag"
    is_eq "$what: the $name job builds what changed" "$(said api) $(said voice) $(said pages)" "$api $voice $pages"
  done
}
release() { g tag "$1"; }

BASE="$(head_now)"
echo "== nothing an image is built from"
after "only tests of the site" no "$BASE" false false false frontend/tests/about-joined-lines.test.ts
after "a test in a folder of its own" no "$BASE" false false false frontend/tests/deep/er/b.test.ts frontend/tests/about-md-cases.json
after "only the Caddyfile" no "$BASE" false false false frontend/Caddyfile
after "docs" no "$BASE" false false false docs/a.md

echo "== something an image is built from"
after "tests and site code" yes new false false true frontend/tests/a.test.ts frontend/src/main.tsx
after "tests after site code no release has yet" no "$(head_now)" false false true frontend/tests/a.test.ts
release v901
after "tests and api code" yes new true false false frontend/tests/about-md-cases.json api/src/main.rs
release v902
after "tests and voice code" yes new false true false frontend/tests/a.test.ts voice/src/main.rs
release v903
after "a file beside the tests" yes new false false true frontend/vite.config.mts
release v904
after "a folder whose name starts like tests" yes new false false true frontend/tests-page/a.ts
release v905
after "a tests folder inside the site code" yes new false false true frontend/src/tests/a.ts
release v906
after "public files" yes new false false true frontend/public/tests/a.png
release v907
after "the cargo files" yes new true true false Cargo.lock
release v908
after "the workflow" yes new true true true .github/workflows/images.yml
release v909

echo "== a test moved into the site code"
mkdir -p "$D/repo/frontend/src"
g mv frontend/tests/a.test.ts frontend/src/a.ts
g commit -q -m move
is_eq "it starts a build" "$(starts frontend/src/a.ts)" yes
is_eq "it names new images" "$(deploy_tag)" "$(head_now)"
job pages
is_eq "the pages are built" "$(said pages)" true
release v910

echo "== site code moved into the tests"
g mv frontend/src/a.ts frontend/tests/a.test.ts
g commit -q -m "move back"
is_eq "it starts a build, github gives the old name too" "$(starts frontend/src/a.ts frontend/tests/a.test.ts)" yes
is_eq "it names new images" "$(deploy_tag)" "$(head_now)"
job pages
is_eq "the pages are built" "$(said pages)" true
release v911

echo "== edits nobody has committed"
echo x >> "$D/repo/frontend/tests/about-md-cases.json"
is_eq "a test edit leaves the images as they are" "$(deploy_dirty) $(ship_tag)" "no $(head_now)"
echo x >> "$D/repo/frontend/src/main.tsx"
is_eq "an edit of the site does not" "$(deploy_dirty) $(ship_tag)" "yes $(head_now)-dirty"

echo "== the lists say the same"
as_filter="$(grep -Ev '^[[:space:]]*(#|$)' "$LIST" | while IFS= read -r line; do
  path="${line#:(exclude)}"
  not=""
  [ "$path" = "$line" ] || not="!"
  [ ! -d "$ROOT/$path" ] || path="$path/**"
  echo "$not$path"
done)"
is_eq "the filter is image-paths, itself, admin and blog" "$(sort "$D/filter")" "$(printf '%s\n' "$as_filter" image-paths 'admin/**' 'blog/**' | sort)"

echo "== no image takes a test"
takes_tests() {
  ruby -e '
    lines = File.read(ARGV[0]).gsub(/\\\n/, " ").lines(chomp: true).map(&:strip)
    puts lines.select { |line|
      next true if line =~ /tests/i || line =~ /--mount=type=bind/i
      next false if line !~ /\A(copy|add)\s/i || line =~ /--from=/i
      line.scan(/[^\s"\[\],]+/)[1..-2].reject { |word| word.start_with?("--") }.any? { |from| from =~ /[*?]/ || File.join("/", from).squeeze("/").sub(%r{(/\.)*/?\z}, "").empty? }
    }
  ' "$1"
}
is_eq "the pages image takes no tests" "$(takes_tests "$ROOT/frontend/Dockerfile")" ""
is_eq "and is built from frontend alone" "$(cat "$D/context")" "frontend frontend/Dockerfile"
while IFS= read -r line; do
  printf 'FROM a\nCOPY src ./src\n%b\n' "$line" > "$D/Dockerfile"
  if [ -n "$(takes_tests "$D/Dockerfile")" ]; then ok "it would see: $line"; else bad "it would miss: $line"; fi
done <<'LINES'
COPY tests ./tests
COPY ["tests", "./tests"]
copy tests ./tests
COPY public \\\n  tests ./
COPY . .
COPY ./ ./
COPY t* ./
RUN --mount=type=bind,source=.,target=/x true
LINES

echo
echo "$PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
