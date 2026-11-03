#!/usr/bin/env bash
# Waits until Google Play services holds its FCM connection (to mtalk.google.com).
# On a freshly booted emulator it can take a minute; until then the app's
# getToken() fails with "No connection" and no push message is delivered.
#
#   bash scripts/ci/wait-fcm-ready.sh [timeout-seconds]
set -euo pipefail

timeout="${1:-180}"
deadline=$((SECONDS + timeout))

gcm_state() { adb shell dumpsys activity service com.google.android.gms/.gcm.GcmService || true; }

until [[ "$(gcm_state)" == *'connected=mtalk.google.com'* ]]; do
  if [ "$SECONDS" -ge "$deadline" ]; then
    echo "Google Play services did not connect to FCM within ${timeout}s"
    gcm_state | head -n 60
    exit 1
  fi
  sleep 2
done
echo "Google Play services connected to FCM after ${SECONDS}s"
