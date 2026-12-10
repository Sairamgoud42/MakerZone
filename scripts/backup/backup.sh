#!/usr/bin/env bash
# Logical backup of a Supabase database (docs/runbooks/backup-restore.md).
#
#   bash scripts/backup/backup.sh <out-dir> <db-url>
#
# Writes, into <out-dir>:
#   roles.sql             custom roles (Supabase's own roles exist in every project)
#   schema.sql            our schemas: tables, functions, triggers, policies, grants
#   data.sql              every row, auth users and storage metadata included
#   storage-policies.sql  our policies on storage.objects: the CLI's schema dump
#                         leaves out Supabase's managed schemas, and these with them
#   fingerprint.txt       what restore.sh must bring back (fingerprint.sql)
#
# Needs Docker (the Supabase CLI runs pg_dump in a container) and psql 17.
# The files hold customer data: keep them encrypted, never commit or upload them.
set -euo pipefail

if [ $# -ne 2 ]; then
  echo "usage: $0 <out-dir> <db-url>" >&2
  exit 2
fi
out=$1
db_url=$2
here=$(cd "$(dirname "$0")" && pwd)

mkdir -p "$out"
started=$(date +%s)

pnpm --silent supabase db dump --db-url "$db_url" --role-only -f "$out/roles.sql"
pnpm --silent supabase db dump --db-url "$db_url" -f "$out/schema.sql"
pnpm --silent supabase db dump --db-url "$db_url" --data-only --use-copy -f "$out/data.sql"
psql "$db_url" -X -q -At -v ON_ERROR_STOP=1 -f "$here/storage-policies.sql" > "$out/storage-policies.sql"
psql "$db_url" -X -q -At -v ON_ERROR_STOP=1 -f "$here/fingerprint.sql" > "$out/fingerprint.txt"

echo "Backed up to $out in $(( $(date +%s) - started ))s:"
ls -l "$out"
