#!/usr/bin/env bash
# 编译 openwiki-server sidecar 并放置为 Tauri externalBin 命名：
#   src-tauri/sidecar/openwiki-server-<target-triple>   —— 供打包（bundler）
#   src-tauri/target/debug/sidecar/openwiki-server      —— 供 cargo dev 运行
#     （plugin-shell 运行时解析 = exe 目录 + externalBin 原样路径，无 triple 后缀）
set -euo pipefail
cd "$(dirname "$0")/.."

TRIPLE="${TARGET_TRIPLE:-$(rustc -Vv | awk '/host:/ {print $2}')}"
OUT="src-tauri"
mkdir -p "$OUT"

echo ">> deno compile sidecar for $TRIPLE"
HOST_TRIPLE="$(rustc -Vv | awk '/host:/ {print $2}')"
if [ "$TRIPLE" != "$HOST_TRIPLE" ]; then
  echo ">> cross compile (host=$HOST_TRIPLE)"
  deno compile -A --target "$TRIPLE" --output "$OUT/openwiki-server-$TRIPLE" apps/server/main.ts
else
  deno compile -A --output "$OUT/openwiki-server-$TRIPLE" apps/server/main.ts
fi

DEBUG_DIR="src-tauri/target/debug"
if [ -d "src-tauri/target/debug" ]; then
  mkdir -p "$DEBUG_DIR"
  cp "$OUT/openwiki-server-$TRIPLE" "$DEBUG_DIR/openwiki-server"
  echo ">> dev copy: $DEBUG_DIR/openwiki-server"
fi

echo ">> done: $OUT/openwiki-server-$TRIPLE"
