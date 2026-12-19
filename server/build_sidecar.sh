#!/usr/bin/env bash
# Gera o executável do servidor e copia como sidecar do Tauri:
#   app/src-tauri/binaries/sottova-server-<alvo>
set -euo pipefail
cd "$(dirname "$0")"
TRIPLE="$(rustc -vV | sed -n 's/^host: //p')"
uv run --with pyinstaller pyinstaller --noconfirm --clean --onefile --name sottova-server \
  --collect-data sottova_server --collect-data certifi --collect-submodules truststore --collect-submodules uvicorn --collect-submodules websockets \
  --hidden-import anyio._backends._asyncio \
  pyinstaller_entry.py
EXT=""; [[ "$TRIPLE" == *windows* ]] && EXT=".exe"
mkdir -p ../app/src-tauri/binaries
cp "dist/sottova-server$EXT" "../app/src-tauri/binaries/sottova-server-$TRIPLE$EXT"
echo "ok: app/src-tauri/binaries/sottova-server-$TRIPLE$EXT"
