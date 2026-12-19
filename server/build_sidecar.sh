#!/usr/bin/env bash
# Gera o executável do servidor e copia como sidecar do Tauri:
#   app/src-tauri/binaries/meetpilot-server-<alvo>
set -euo pipefail
cd "$(dirname "$0")"
TRIPLE="$(rustc -vV | sed -n 's/^host: //p')"
uv run --with pyinstaller pyinstaller --noconfirm --clean --onefile --name meetpilot-server \
  --collect-data meetpilot_server --collect-submodules uvicorn --collect-submodules websockets \
  --hidden-import anyio._backends._asyncio \
  pyinstaller_entry.py
EXT=""; [[ "$TRIPLE" == *windows* ]] && EXT=".exe"
mkdir -p ../app/src-tauri/binaries
cp "dist/meetpilot-server$EXT" "../app/src-tauri/binaries/meetpilot-server-$TRIPLE$EXT"
echo "ok: app/src-tauri/binaries/meetpilot-server-$TRIPLE$EXT"
