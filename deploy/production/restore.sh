#!/usr/bin/env bash
# Installed as /srv/data/stacks/chordially/restore.sh (from deploy/production/).
#
#   ./restore.sh <dump-file> <new-database-name>     e.g. ./restore.sh /srv/data/backups/chordially/chordially-daily-….dump chordially_restored
#
# Restores a backup into a NEW database beside the live one and checks it. It never drops, overwrites or switches the
# live database: switching is a separate, deliberate step (stop the API, point DATABASE_URL at the restored
# database, start the API). Use it for the monthly restore drill too,
# then drop the drill database.
set -euo pipefail

DUMP=${1:?usage: restore.sh <dump-file> <new-database-name>}
TARGET=${2:?usage: restore.sh <dump-file> <new-database-name>}
CONTAINER=${CONTAINER:-chordially-postgres}

[[ "$TARGET" =~ ^[a-z][a-z0-9_]{0,62}$ ]] || { echo "database name must be lower-case letters, digits and _" >&2; exit 2; }
[[ "$TARGET" != chordially ]] || { echo "refusing to restore over the live database" >&2; exit 2; }

# The checksum written by backup.sh must match before anything is restored.
( cd "$(dirname "$DUMP")" && sha256sum -c "$(basename "$DUMP").sha256" )

psql() { docker exec -i "$CONTAINER" psql -U chordially -d "$1" -v ON_ERROR_STOP=1 -Atq "${@:2}"; }
if [[ -n "$(psql postgres -c "select 1 from pg_database where datname = '$TARGET'")" ]]; then
  echo "database $TARGET already exists; choose a new name" >&2
  exit 2
fi

docker exec "$CONTAINER" createdb -U chordially "$TARGET"
docker exec -i "$CONTAINER" pg_restore -U chordially -d "$TARGET" --no-owner --no-privileges --exit-on-error < "$DUMP"

# What a restored copy must contain: every migration, the append-only audit triggers, and the audit trail itself.
psql "$TARGET" -F ' ' -c "select 'migrations', count(*) from _prisma_migrations where finished_at is not null
  union all select 'audit_triggers', count(*) from pg_trigger where tgname like 'audit_event%'
  union all select 'audit_events', count(*) from \"AuditEvent\"
  union all select 'content_releases', count(*) from \"ContentRelease\""
echo "restored into $TARGET (the live database is unchanged)"
