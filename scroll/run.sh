#!/bin/bash
# run.sh <simulator> <bundle id> <runner.xctestrun> <label>: one cold run, figures in out/<label>.json
# It deletes nothing: each run needs a new label, and the server gives its pictures new names.
set -eu
[ $# -eq 4 ] || { echo "Four arguments needed" >&2; exit 1; }
for value in "$@"; do [ -n "$value" ] || { echo "An argument is empty" >&2; exit 1; }; done
simulator=$1 app=$2 runner=$3 label=$4
case "$label" in *[!A-Za-z0-9-]*) echo "A label holds letters, digits and dashes" >&2; exit 1 ;; esac
here=$(cd "$(dirname "$0")" && pwd)
[ -n "$here" ] || exit 1
cd "$here"
mkdir -p out
out="$here/out/$label"
[ ! -e "$out.json" ] && [ ! -e "$out.xcresult" ] || { echo "out/$label exists" >&2; exit 1; }
xcrun simctl terminate "$simulator" "$app" 2>/dev/null || true
node server.mjs > "$out.server.log" 2>&1 &
server=$!
trap 'kill "$server" 2>/dev/null || true' EXIT
for _ in $(seq 50); do grep -q ready "$out.server.log" && break; sleep 0.1; done
kill -0 "$server" || { echo "The server did not start" >&2; exit 1; }
TEST_RUNNER_BENCH_APP="$app" TEST_RUNNER_BENCH_LIB="$here/hitch.dylib" TEST_RUNNER_BENCH_OUT="$out.json" \
  xcodebuild test-without-building -xctestrun "$runner" -destination "platform=iOS Simulator,id=$simulator" \
  -collect-test-diagnostics never -only-testing:TangowUITests/Bench -resultBundlePath "$out.xcresult" > "$out.log" 2>&1 \
  || echo "The test failed: this run is not valid" >&2
grep -E "Bench.swift.*error" "$out.log" | cut -d: -f2- | cut -c1-200 || true
curl -s http://127.0.0.1:3990/count > "$out.count.json"
python3 - "$out.json" "$out.count.json" "$label" <<'P'
import json,sys
d=json.load(open(sys.argv[1])); n=json.load(open(sys.argv[2]))
f=lambda p:f"{p['scrolled_s']:5.1f}s {p['points']/1000:5.1f}kpt hitch {p['hitch_ms']:6.1f}ms worst {p['worst_ms']:5.1f}ms late {p['late']:3d}/{p['frames']} main {p['busy_ms']/p['scrolled_s']/10:4.1f}%"
print(f"{sys.argv[3]:12} older {f(d['older'])} | newer {f(d['newer'])} | mem {d['base_mb']:.0f}->{d['peak_mb']:.0f}MB | asked {n['asked']} artifacts in {n['requests']} requests, {n['unknown']} unknown")
P
