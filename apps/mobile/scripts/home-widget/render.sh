#!/bin/bash
# Pass a booted simulator UDID. No app installation or Simulator window needed.
set -eu
cd "$(dirname "$0")/../.."
out="$PWD/../../test-report/home-widget"
mkdir -p "$out"
xcrun --sdk iphonesimulator swiftc -parse-as-library -target "$(uname -m)-apple-ios17.0-simulator" \
  targets/_shared/*.swift targets/widget/{Drawing,WidgetPath,HomeCard,Timeline}.swift \
  scripts/home-widget/Render.swift -o "$out/Render"
xcrun xcstringstool compile targets/widget/Localizable.xcstrings --output-directory "$out"
cp assets/icon.png "$out/tangow-mark.png"
sips -s format png ../../packages/avatars/characters/atlas-mini.webp --out "$out/avatar-atlas.png" >/dev/null
xcrun simctl spawn "${1:?Pass a booted simulator UDID}" "$out/Render" \
  "$PWD/../../packages/core/src/home-widget/corpus" "$out" -AppleLanguages '(fr)'
