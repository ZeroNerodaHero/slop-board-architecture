#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
python3 -B - "$ROOT" <<'PY'
import os
import re
import sys

root = sys.argv[1]
for k in [k for k in os.environ if k.startswith("SLOP_")]:
    del os.environ[k]
sys.path.insert(0, os.path.join(root, "scripts", "fleet"))
import node
import replicas

APIS = 3
COMPOSE_WORK = 5
LAST_LOOK = 4
SPARE_FOR_THE_REST = 300
passed = failed = 0


def text(path):
    with open(os.path.join(root, path)) as f:
        return f.read()


def one(path, pattern):
    found = re.findall(pattern, text(path), re.M)
    if len(set(found)) != 1:
        sys.exit(f"{path}: expected one value for {pattern}, found {found}")
    return float(found[0])


def secs(path, name):
    return one(path, rf"^(?:pub\(crate\) )?const {name}: Duration = Duration::from_secs\((\d+)\);$")


def check(what, ok):
    global passed, failed
    passed, failed = passed + bool(ok), failed + (not ok)
    print(f"  {'ok  ' if ok else 'FAIL'} {what}")


api = re.search(r"^  api:\n(.*?)^  \w", text("docker-compose.yml"), re.M | re.S).group(1)
stop = float(re.search(r"^    stop_grace_period: (\d+)s$", api, re.M).group(1))
by_hand = {
    "scripts/fleet/node.py": node.STOP_SECS,
    "scripts/deploy.sh": one("scripts/deploy.sh", r"^STOP_SECS=(\d+)$"),
    "api/src/node_ctl.rs": one("api/src/node_ctl.rs", r"^const STOP_GRACE_SECS: u64 = (\d+);$"),
}
socket, finish, fleet, ctl = "api/src/socket.rs", "api/src/finish.rs", "api/src/fleet.rs", "api/src/node_ctl.rs"

print(f"an api gets {stop:.0f}s to stop")
own = secs(socket, "DRAIN_GRACE") + secs(finish, "LONGEST_SILENCE_AT_A_STOP") + secs(socket, "DRAIN_LIMIT") + secs(finish, "FINISH_LIMIT")
for where, limit in by_hand.items():
    check(f"{where} gives {limit:.0f}s by hand, the same as a deploy", limit == stop)
    check(f"{where} leaves room for the api's own waits, {own:.0f}s", limit >= own)
check(f"a deploy leaves room for the api's own waits, {own:.0f}s", stop >= own)

print("nothing on the way takes that time away")
overlays = {f: text(f"fleet/{f}") for f in sorted(os.listdir(os.path.join(root, "fleet"))) if f.endswith(".yml") and f != "slots.yml"}
check(f"{', '.join(overlays)} set no stop limit or wait of their own", not any(re.search(r"stop_grace_period|stop_signal|DRAIN_GRACE", t) for t in overlays.values()))
check("the api waits its default time before it ends", re.search(r"^      DRAIN_GRACE: \$\{DRAIN_GRACE:-\}$", api, re.M) and "stop_signal" not in api)
check("api-2 and up get the same time", replicas.copy_instance({"stop_grace_period": f"{stop:.0f}s"}, "api", 2, True).get("stop_grace_period") == f"{stop:.0f}s")
hand = text("scripts/fleet/node.py"), text("scripts/deploy.sh"), text("api/src/node_ctl.rs")
check("every stop in node.py uses STOP_SECS", re.findall(r'"stop", "-t", ([^,\]]+)', hand[0]) == ["str(STOP_SECS)"] * 3 and len(re.findall(r'"stop", ', hand[0])) == 3)
check("every stop in deploy.sh uses STOP_SECS", set(re.findall(r'"\$\{DOCKER\[@\]\}" (?:compose )?stop ([^>]*?) >', hand[1])) == {'-t "$STOP_SECS" "$c"'})
check("node-ctl sends STOP_GRACE_SECS", re.findall(r"\?t=([^\"]+)", hand[2]) == ["{STOP_GRACE_SECS}"])
ups = re.findall(r"compose (?:--profile voice )?up [^\n]*", hand[1]) + re.findall(r'"up", "-d"[^\n]*', hand[0])
check(f"none of the {len(ups)} compose ups sets a limit of its own", ups and not any(re.search(r"[\s\"](-t|--timeout)[\s\"=]", u) for u in ups))

print("a step of a roll ends inside fleet's lease")
lease = one(fleet, r"^pub\(crate\) const LEASE_SECS: i64 = (\d+);$")
caddy = 2 * secs(fleet, "CADDY_TIMEOUT")
probe = one(fleet, r"^const PROBE_TIMEOUT: Duration = Duration::from_millis\((\d+)\);$") / 1000
done = secs(fleet, "DONE_WITHIN") + 1 + 2 * probe
steps = {}
for where, drain, ready, soak in (
    ("scripts/fleet/node.py", node.TIMES["drain_api"], node.TIMES["ready"], node.TIMES["soak"]),
    ("scripts/deploy.sh", *(one("scripts/deploy.sh", rf'^{k}="\$\{{{k}:-(\d+)\}}"$') for k in ("ROLL_DRAIN_API", "ROLL_READY", "ROLL_SOAK"))),
):
    need = caddy + drain + stop + COMPOSE_WORK + ready + LAST_LOOK + done
    steps[where] = need + caddy + soak + LAST_LOOK
    check(f"{where}: caddy {caddy:.0f} + drain {drain:.0f} + stop {stop:.0f} + compose {COMPOSE_WORK} + start {ready:.0f} + last look {LAST_LOOK} + done {done:.0f} = {need:.0f}s, under the lease of {lease:.0f}s in whole seconds", need <= lease - 1)

print(f"{APIS} apis that each take the full time end inside the limits of a promote")
roll = APIS * (secs(fleet, "DONE_WITHIN") + steps["scripts/fleet/node.py"])
runner = 60 * one("api/src/script_run.rs", r"^pub\(crate\) const LIMIT: Duration = Duration::from_secs\((\d+) \* 60\);$")
on_node = one("scripts/node.sh", r"\$\{NODE_STEP_SECS:-(\d+)\}")
for what, limit in (("the node's own limit", on_node), ("the runner's limit", runner)):
    check(f"{roll:.0f}s and {SPARE_FOR_THE_REST}s for everything else fit in {what}, {limit:.0f}s", roll + SPARE_FOR_THE_REST <= limit)

print("a stop from the fleet page is waited for all the way")
by_page = by_hand["api/src/node_ctl.rs"]
answer = by_page + one(ctl, r"^const LIFECYCLE_TIMEOUT: Duration = Duration::from_secs\(STOP_GRACE_SECS \+ (\d+)\);$")
proxy = min(one("fleet/ctl-docker.cfg", rf"^  timeout {side} (\d+)s$") for side in ("client", "server"))
page = secs(fleet, "CTL_STOP_TIMEOUT")
look = secs(ctl, "DOCKER_TIMEOUT")
check(f"docker's proxy waits {proxy:.0f}s and node-ctl {answer:.0f}s for a stop of up to {by_page:.0f}s", by_page + 10 <= proxy and answer <= proxy)
check("a stop from the page is asked with that wait", ".timeout(fleet::CTL_STOP_TIMEOUT)" in text("api/src/fleet_ui.rs"))
check(f"fleet waits {page:.0f}s for node-ctl's {look:.0f} + {answer:.0f}s", page > look + answer)

print(f"\n{passed} passed, {failed} failed")
sys.exit(1 if failed else 0)
PY
