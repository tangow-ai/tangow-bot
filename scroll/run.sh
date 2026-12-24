#!/bin/bash
# run.sh <simulator> <bundle id> <runner.xctestrun> <label>: one cold run, figures in out/<label>.json
[ $# -eq 4 ] || { echo "Four arguments needed" >&2; exit 1; }
set -u
cd "$(dirname "$0")" || exit 1; mkdir -p out; out=$PWD/out/$4.json; rm -f "$out"; rm -rf "out/$4.xcresult"
xcrun simctl terminate $1 $2 2>/dev/null
# Pictures are downloaded again on every run.
data=$(xcrun simctl get_app_container "$1" "$2" data)
# Never erase anything but a simulator app's own folder.
case "$data" in */CoreSimulator/Devices/*/data/Containers/Data/Application/?*) ;; *) echo "No app container: $data" >&2; exit 1 ;; esac
rm -rf "$data/Library/Caches" "$data/tmp"; mkdir -p "$data/Library/Caches" "$data/tmp"
TEST_RUNNER_BENCH_APP=$2 TEST_RUNNER_BENCH_LIB=$PWD/hitch.dylib TEST_RUNNER_BENCH_OUT=$out \
  xcodebuild test-without-building -xctestrun "$3" -destination "platform=iOS Simulator,id=$1" -collect-test-diagnostics never \
  -only-testing:TangowUITests/Bench -resultBundlePath out/$4.xcresult > out/$4.log 2>&1
grep -E "Bench.swift.*error" out/$4.log | cut -d: -f2- | cut -c1-200
python3 - "$out" "$4" <<'P'
import json,sys
d=json.load(open(sys.argv[1]))
f=lambda p:f"{p['scrolled_s']:5.1f}s {p['points']/1000:5.1f}kpt hitch {p['hitch_ms']:6.0f}ms worst {p['worst_ms']:4.0f}ms late {p['late']:3d}/{p['frames']} main {p['busy_ms']/p['scrolled_s']/10:4.1f}%"
print(f"{sys.argv[2]:16} older {f(d['older'])} | newer {f(d['newer'])} | mem {d['base_mb']:.0f}->{d['peak_mb']:.0f}MB")
P
