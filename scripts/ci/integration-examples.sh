#!/usr/bin/env bash
# The example files the integration job runs on an API level, one per line.
#
#   bash scripts/ci/integration-examples.sh <api-level>
set -euo pipefail

# Verified stable on an emulator: individual actions + assertions, read-after-action
# state, and daemon-resolved batches with a permission dialog.
echo examples/individual/forms.individual.test.ts
echo examples/individual/async.individual.test.ts
echo examples/batch/e2e-flow.batch.test.ts

# The device-level examples - not yet verified on API 28/30.
if [ "$1" = "34" ]; then
  echo examples/individual/lifecycle.individual.test.ts
  echo examples/individual/interruptions.individual.test.ts
  echo examples/individual/api.individual.test.ts
  echo examples/individual/api-request.individual.test.ts
  echo examples/individual/api-login.individual.test.ts
  echo examples/individual/network.individual.test.ts
  echo examples/individual/notifications.individual.test.ts
  echo examples/individual/update.individual.test.ts
fi
