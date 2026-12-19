#!/usr/bin/env bash
# Compila o helper de áudio e copia como sidecar do Tauri.
# Uso (no macOS): ./build.sh   → app/src-tauri/binaries/sottova-audio-<arquitetura>
set -euo pipefail
cd "$(dirname "$0")"
swift build -c release
TRIPLE="$(rustc -vV | sed -n 's/^host: //p')"
mkdir -p ../../src-tauri/binaries
cp .build/release/sottova-audio "../../src-tauri/binaries/sottova-audio-${TRIPLE}"
echo "ok: src-tauri/binaries/sottova-audio-${TRIPLE}"
