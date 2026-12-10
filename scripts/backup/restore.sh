#!/usr/bin/env bash
# Restores a backup made by backup.sh into a NEW, EMPTY Supabase project
# (docs/runbooks/backup-restore.md), then checks it against the backup's
# fingerprint.
#
#   bash scripts/backup/restore.sh <backup-dir> <target-db-url> [--allow-row-changes]
#
# One transaction: if any statement fails, nothing is restored. Triggers stay
# quiet while rows load (session_replication_role = replica), so audit rows,
# daily summaries and reminders are not written twice.
#
# Refuses a target that already has our tables: this never overwrites a live
# database. Fixing data in production is done from a restored copy (runbook).
#
# --allow-row-changes: the source was in use while it was backed up, so row
# counts may differ from its fingerprint; structure must still match exactly.
set -euo pipefail

if [ $# -lt 2 ] || [ $# -gt 3 ]; then
  echo "usage: $0 <backup-dir> <target-db-url> [--allow-row-changes]" >&2
  exit 2
fi
dir=$1
db_url=$2
allow_row_changes=${3:-}
here=$(cd "$(dirname "$0")" && pwd)

for file in roles.sql schema.sql data.sql history-schema.sql history-data.sql \
  extensions.sql default-privileges.sql supabase-schemas.sql fingerprint.txt; do
  [ -f "$dir/$file" ] || { echo "$dir/$file is missing: not a backup.sh backup." >&2; exit 1; }
done

existing=$(psql "$db_url" -X -q -At -v ON_ERROR_STOP=1 -c "select to_regclass('public.tenants') is not null")
if [ "$existing" = "t" ]; then
  echo "The target already has MakerZone tables. Restore only into a new, empty project." >&2
  exit 1
fi

# Order matters:
#   1. roles
#   2. extensions, under the new project's own defaults (as our first migration
#      created them), so their functions stay callable
#   3. the source's default grants in place of the new project's, so objects
#      created next get the source's grants (anon gets nothing, and so on)
#   4. schema and migration history
#   5. rows, with triggers quiet
#   6. what we add to auth and storage: policies, the sign-up trigger
started=$(date +%s)
psql "$db_url" -X -q -v ON_ERROR_STOP=1 --single-transaction \
  -f "$dir/roles.sql" \
  -f "$dir/extensions.sql" \
  -f "$here/reset-default-privileges.sql" \
  -f "$dir/default-privileges.sql" \
  -f "$dir/schema.sql" \
  -f "$dir/history-schema.sql" \
  -c "set session_replication_role = replica" \
  -f "$dir/data.sql" \
  -f "$dir/history-data.sql" \
  -f "$dir/supabase-schemas.sql"
echo "Restored in $(( $(date +%s) - started ))s."

after=$(mktemp)
psql "$db_url" -X -q -At -v ON_ERROR_STOP=1 -f "$here/fingerprint.sql" > "$after"
if [ "$allow_row_changes" = "--allow-row-changes" ]; then
  if ! diff -u <(grep -v '^rows ' "$dir/fingerprint.txt") <(grep -v '^rows ' "$after"); then
    echo "The restored structure differs from the backup's source (above)." >&2
    exit 1
  fi
  diff -u <(grep '^rows ' "$dir/fingerprint.txt") <(grep '^rows ' "$after") || true
  echo "Structure matches; row counts above may differ (source in use during the backup)."
else
  if ! diff -u "$dir/fingerprint.txt" "$after"; then
    echo "The restore differs from the backup's source (above)." >&2
    exit 1
  fi
  echo "The restore matches the backup's source: $(grep -c '^rows ' "$after") tables, $(wc -l < "$after") facts."
fi
