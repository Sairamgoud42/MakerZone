#!/usr/bin/env bash
# Smoke test for a deployment (requirements §21.2 steps 9 and 10;
# docs/runbooks/deploy.md). Used by the Release and Staging workflows.
#
#   bash scripts/deploy/smoke.sh <app-url> [<commit-sha>]
#
# 1. GET /api/health answers ok. Given a commit, it waits (SMOKE_WAIT_SECONDS,
#    default 300) until the app reports that version: the new deployment is the
#    one answering. A deployment built without its commit reports "dev"; that
#    passes with a warning.
# 2. GET /api/health/ready answers 200: the database answers and notifications
#    go out on time (three tries, 10 s apart).
# 3. GET /login answers 200: pages render.
set -euo pipefail

base="${1:?usage: smoke.sh <app-url> [<commit-sha>]}"
base="${base%/}"
want="${2:-}"
want="${want:0:7}"
wait_seconds="${SMOKE_WAIT_SECONDS:-300}"

body=$(mktemp)
trap 'rm -f "$body"' EXIT

# Prints the HTTP status of GET <path> (curl prints 000 when the request fails) and keeps the body.
status_of() { curl -sS --max-time 15 -o "$body" -w '%{http_code}' "$base$1" 2> /dev/null || true; }

# 1. The new deployment answers.
deadline=$(( $(date +%s) + wait_seconds ))
while :; do
  status=$(status_of /api/health)
  version=$(sed -n 's/.*"version":"\([^"]*\)".*/\1/p' "$body")
  if [ "$status" = 200 ] && { [ -z "$want" ] || [ "$version" = "$want" ] || [ "$version" = dev ]; }; then
    break
  fi
  if [ "$(date +%s)" -ge "$deadline" ]; then
    echo "::error::$base/api/health answered $status with version '${version:-none}', expected ${want:-any} (waited ${wait_seconds}s)."
    exit 1
  fi
  sleep 10
done
if [ -n "$want" ] && [ "$version" = dev ]; then
  echo "::warning::$base/api/health reports version 'dev': this deployment was built without its commit, so it cannot be confirmed as $want."
fi
echo "ok  /api/health (version $version)"

# 2. Ready: the database and the notification queue.
for try in 1 2 3; do
  status=$(status_of /api/health/ready)
  [ "$status" = 200 ] && break
  [ "$try" = 3 ] || sleep 10
done
if [ "$status" != 200 ]; then
  echo "::error::$base/api/health/ready answered $status: $(cat "$body")"
  exit 1
fi
echo "ok  /api/health/ready"

# 3. Pages render.
status=$(status_of /login)
if [ "$status" != 200 ]; then
  echo "::error::$base/login answered $status."
  exit 1
fi
echo "ok  /login"
