#!/usr/bin/env bash
# Runs example test files against the connected emulator. On failure, prints
# what is on screen and why the app is not in front, saves a screenshot to
# results/failure-screen.png, and exits 1.
#
#   bash scripts/ci/run-examples.sh <timeout> <test file>...
#   bash scripts/ci/run-examples.sh 30m examples/individual/forms.individual.test.ts
set -uo pipefail

limit="$1"
shift

timeout "$limit" pnpm tetrip:run "$@" && exit 0

echo '--- focus ---'
adb shell dumpsys window | grep -E 'mCurrentFocus|mFocusedApp'
adb shell dumpsys power | grep -E 'mWakefulness=|mHoldingDisplaySuspendBlocker'
echo '--- testapp pid ---'
adb shell pidof com.tetrip.testapp
echo '--- logcat ---'
adb logcat -d -s tetrip:V AndroidRuntime:V ActivityManager:V ActivityTaskManager:V TetripPush:V FirebaseMessaging:V | tail -n 300
mkdir -p results
adb exec-out screencap -p > results/failure-screen.png
exit 1
