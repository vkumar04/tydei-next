#!/usr/bin/env bash
set -euo pipefail
ENVIRONMENT="${RAILWAY_E2E_ENVIRONMENT:-dev}"
if [ "$ENVIRONMENT" = "production" ]; then
  echo "refusing to run e2e writes against production" >&2
  exit 1
fi
E2E_DATABASE_URL="$(railway variables --environment "$ENVIRONMENT" --service Postgres --json | jq -r '.DATABASE_PUBLIC_URL')"
if [ -z "$E2E_DATABASE_URL" ] || [ "$E2E_DATABASE_URL" = "null" ]; then
  echo "could not read DATABASE_PUBLIC_URL for Railway environment $ENVIRONMENT" >&2
  exit 1
fi
export E2E_DATABASE_URL
export E2E_BASE_URL="${E2E_BASE_URL:-https://tydei-app-dev.up.railway.app}"
exec bunx playwright test --project=e2e-setup --project=e2e "$@"
