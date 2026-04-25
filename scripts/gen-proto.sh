#!/usr/bin/env bash
# Regenerate packages/client/src/generated/device.ts from proto/device.proto.
#
# Requirements:
#   - protoc in PATH  (winget install Google.Protobuf  |  brew install protobuf  |  apt install protobuf-compiler)
#   - pnpm install already run (provides ts-proto in packages/client/node_modules/)
#
# Run from the repo root:
#   bash scripts/gen-proto.sh

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT_DIR="$REPO_ROOT/packages/client/src/generated"
mkdir -p "$OUT_DIR"

# ── Windows (Git Bash / MSYS2) ────────────────────────────────────────────────
# Windows protoc cannot spawn a plugin whose path contains spaces. We write a
# tiny .cmd wrapper to a space-free temp dir and point protoc at that instead.
if [[ "$OSTYPE" == msys* || "$OSTYPE" == cygwin* ]]; then
  PLUGIN_JS="$(cygpath -w "$REPO_ROOT/packages/client/node_modules/ts-proto/build/plugin.js")"
  WRAP_DIR="/c/Temp/moblight-proto-gen"
  mkdir -p "$WRAP_DIR"
  printf '@echo off\r\nnode "%s"\r\n' "$PLUGIN_JS" > "$WRAP_DIR/protoc-gen-ts_proto.cmd"

  PLUGIN_ARG="$(cygpath -w "$WRAP_DIR")/protoc-gen-ts_proto.cmd"
  OUT_ARG="$(cygpath -w "$OUT_DIR")"
  I_ARG="$(cygpath -w "$REPO_ROOT/proto")"
  PROTO_ARG="$(cygpath -w "$REPO_ROOT/proto/device.proto")"
else
  # ── Unix ────────────────────────────────────────────────────────────────────
  PLUGIN_ARG="$REPO_ROOT/packages/client/node_modules/.bin/protoc-gen-ts_proto"
  OUT_ARG="$OUT_DIR"
  I_ARG="$REPO_ROOT/proto"
  PROTO_ARG="$REPO_ROOT/proto/device.proto"
fi

protoc \
  "--plugin=protoc-gen-ts_proto=$PLUGIN_ARG" \
  "--ts_proto_out=$OUT_ARG" \
  "--ts_proto_opt=outputServices=grpc-js,env=node,esModuleInterop=true,snakeToCamel=false,longs=String,enums=String" \
  "-I$I_ARG" \
  "$PROTO_ARG"

echo "Generated $OUT_DIR/device.ts"
