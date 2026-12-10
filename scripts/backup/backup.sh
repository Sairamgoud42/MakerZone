#!/usr/bin/env bash
# Logical backup of a Supabase database (docs/runbooks/backup-restore.md),
# following Supabase's "Backup and restore using the CLI" guide.
#
#   bash scripts/backup/backup.sh <out-dir> <db-url>
#
# Writes, into <out-dir>:
#   roles.sql             custom roles (Supabase's own roles exist in every project)
#   schema.sql            our schemas: tables, functions, triggers, policies, grants
#   data.sql              every row, auth users and storage metadata included
#   history-schema.sql    the migration history table (supabase_migrations), which
#   history-data.sql      the main dumps leave out: without it, the restored
#                         project would not know which migrations it has
#   extensions.sql        the source's extensions, created first (extensions.sql)
#   default-privileges.sql  the source's default grants on new objects, applied
#                         before the schema so restored objects get the source's
#                         grants, not a new project's (default-privileges.sql)
#   supabase-schemas.sql  what we add to Supabase's auth and storage schemas
#                         (storage policies, the sign-up trigger): the CLI's
#                         schema dump leaves those schemas out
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
dump() { pnpm --silent supabase db dump --db-url "$db_url" "$@"; }

mkdir -p "$out"
started=$(date +%s)

dump --role-only -f "$out/roles.sql"
dump -f "$out/schema.sql"
# Supabase's own vector-bucket tables: not ours, and postgres may not write them.
dump --data-only --use-copy -x storage.buckets_vectors -x storage.vector_indexes -f "$out/data.sql"
dump --schema supabase_migrations -f "$out/history-schema.sql"
dump --schema supabase_migrations --data-only --use-copy -f "$out/history-data.sql"
for part in extensions default-privileges supabase-schemas; do
  psql "$db_url" -X -q -At -v ON_ERROR_STOP=1 -f "$here/$part.sql" > "$out/$part.sql"
done
psql "$db_url" -X -q -At -v ON_ERROR_STOP=1 -f "$here/fingerprint.sql" > "$out/fingerprint.txt"

# Lines a new project refuses (Supabase's guide: comment them out). Hosted
# projects have them; the local stack doesn't.
sed -i -E 's/^(ALTER .* OWNER TO "supabase_admin";)$/-- \1/' "$out/schema.sql" "$out/history-schema.sql"
sed -i -E 's/^(GRANT "postgres" TO "cli_login_postgres".*)$/-- \1/' "$out/roles.sql"

echo "Backed up to $out in $(( $(date +%s) - started ))s:"
ls -l "$out"
