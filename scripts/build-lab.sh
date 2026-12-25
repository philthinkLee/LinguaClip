#!/bin/bash
# Never invoke npm release/postrelease here. Bundle in target only.
set -euo pipefail
cd "$(dirname "$0")/.."
bash scripts/build-align.sh
export LINGUACLIP_PREVIEW=1
export CARGO_TARGET_DIR="$PWD/src-tauri/target/lab"
node_modules/.bin/tauri build --bundles app --config src-tauri/lab.conf.json
app="$CARGO_TARGET_DIR/release/bundle/macos/LinguaClip Lab.app"
test "$(plutil -extract CFBundleIdentifier raw "$app/Contents/Info.plist")" = com.linguaclip.lab
codesign --verify --deep --strict "$app"
echo "$app"
