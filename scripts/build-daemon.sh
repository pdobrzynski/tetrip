#!/usr/bin/env bash
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DAEMON_DIR="$REPO_ROOT/packages/daemon"
APK_SRC="$DAEMON_DIR/app/build/outputs/apk/release/app-release.apk"
APK_DST="$REPO_ROOT/packages/cli/apks/tetrip-daemon.apk"

echo "Building daemon APK..."
cd "$DAEMON_DIR"
./gradlew assembleRelease

if [ ! -f "$APK_SRC" ]; then
  echo "Build succeeded but APK not found at expected path: $APK_SRC" >&2
  exit 1
fi

cp "$APK_SRC" "$APK_DST"
echo "Copied to packages/cli/apks/tetrip-daemon.apk"
