#!/usr/bin/env bash
# Installed as /srv/data/stacks/chordially/backup.sh (from deploy/production/).
# Logical backup of the Chordially production database to the external SSD: verified, checksummed, bounded retention.
# Run by deploy.sh before every deployment, by hand before any manual change, and daily from chordially-backup.timer.
#   ./backup.sh            daily dump (the last KEEP_DAILY are kept)
#   ./backup.sh <label>    labelled dump, e.g. pre-deploy (kept until removed by hand)
set -euo pipefail

BACKUP_DIR=${BACKUP_DIR:-/srv/data/backups/chordially}
KEEP_DAILY=${KEEP_DAILY:-14}
CONTAINER=${CONTAINER:-chordially-postgres}
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
LABEL=${1:-daily}
OUT="$BACKUP_DIR/chordially-$LABEL-$STAMP.dump"

umask 077
mkdir -p "$BACKUP_DIR"
trap 'rm -f -- "$OUT.partial"' EXIT # an interrupted or failed dump never stays behind

# Custom format (compressed, restorable table by table). Runs inside the database container over its local socket,
# so no password is passed on a command line.
docker exec "$CONTAINER" pg_dump -U chordially -d chordially --format=custom --no-owner --no-privileges \
  > "$OUT.partial"

# A dump that cannot be listed is not a backup.
docker exec -i "$CONTAINER" pg_restore --list < "$OUT.partial" > /dev/null
mv "$OUT.partial" "$OUT"
# Checksum file names the dump relative to its directory, so `sha256sum -c` works wherever the pair is copied.
( cd "$BACKUP_DIR" && sha256sum "$(basename "$OUT")" > "$(basename "$OUT").sha256" )

# Retention applies to daily dumps only; labelled dumps (pre-migrate, pre-deploy) are kept until removed by hand.
shopt -s nullglob
daily=("$BACKUP_DIR"/chordially-daily-*.dump)
if ((${#daily[@]} > KEEP_DAILY)); then
  ls -1t "${daily[@]}" | tail -n +$((KEEP_DAILY + 1)) | while read -r old; do
    rm -f -- "$old" "$old.sha256"
  done
fi

echo "backup ok: $OUT ($(du -h "$OUT" | cut -f1))"
