#!/usr/bin/env bash
# Prepares the running emulator for the examples: screen on and unlocked,
# testapp and the daemon installed, the daemon started and forwarded on tcp:7777.
#
#   bash scripts/ci/connect-daemon.sh
set -euo pipefail

# Keep the screen on and unlocked: a fresh emulator turns it off after a minute, and an app
# launched behind the lock screen never shows up. stayon applies while charging (always, here).
adb shell svc power stayon true
adb shell input keyevent KEYCODE_WAKEUP
adb shell wm dismiss-keyguard

adb install -r apps/testapp/app/build/outputs/apk/debug/app-debug.apk
pnpm tetrip:install

# Exits once gRPC is ready. On failure, show whether the daemon process is alive and why it died.
if ! pnpm tetrip:connect --timeout 30000; then
  echo '--- daemon process ---'
  adb shell ps -A | grep -i tetrip || true
  echo '--- listening on :7777 (0x1E61) ---'
  adb shell cat /proc/net/tcp /proc/net/tcp6 | grep -i ':1E61' || true
  echo '--- logcat ---'
  adb logcat -d -s tetrip:V AndroidRuntime:V ActivityManager:V TestRunner:V System.err:V | tail -n 300
  exit 1
fi
