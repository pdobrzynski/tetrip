#!/usr/bin/env bash
# Builds testapp 1.0 and 2.0 for the app-update example:
#   apps/testapp/build/versions/testapp-v1.apk
#   apps/testapp/build/versions/testapp-v2.apk
# Extra arguments go to Gradle, e.g.  pnpm testapp:versions -Pfcm=true
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
testapp="$root/apps/testapp"
out="$testapp/build/versions"
mkdir -p "$out"

for v in 1 2; do
  (cd "$testapp" && bash "$root/packages/daemon/gradlew" assembleDebug -q -PversionCode=$v -PversionName=$v.0 "$@")
  cp "$testapp/app/build/outputs/apk/debug/app-debug.apk" "$out/testapp-v$v.apk"
  echo "built $out/testapp-v$v.apk"
done
