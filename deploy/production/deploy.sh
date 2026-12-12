#!/usr/bin/env bash
# Installed as /srv/data/stacks/chordially/deploy.sh (from deploy/production/).
#
#   ./deploy.sh <image>                     e.g. ./deploy.sh ghcr.io/inchordsync/chordially-api@sha256:<64 hex digits>
#   ./deploy.sh <image> --apply-migrations  only when the release adds migrations and they are approved
#
# The image is built, published and attested by GitHub Actions (.github/workflows/publish-image.yml); the BMAX never
# builds it. A new deployment must name the image by DIGEST: registry tags can be moved, a digest cannot. Tags of the
# GHCR image (even the full commit SHA), `latest`, other repositories and untagged names are refused. The image is
# pulled first, with the registry login kept in ./docker-config (override with DOCKER_CONFIG) so that no other
# application's Docker login is read or changed, and the pulled image must report exactly the requested digest. The
# running API is not touched until then. The image already configured (the rollback target) may be in any form.
#
# Replaces only the chordially-api container: the database container, its data and every other stack are never
# stopped, removed or recreated. A pre-deploy backup is taken first. The configured image (CHORDIALLY_API_IMAGE in
# .env) only stays on the new image if the new API becomes healthy; on any failure it goes back to the image that was
# configured before, and the previous API is started again when it had already been replaced.
#
# Migrations are forward-only. A failed deployment never reverses a migration that was applied: the script reports
# how many were applied, and the pre-deploy dump is the way back if the previous image cannot run on the new schema.
#
# The last line on stdout is `deploy: RESULT=<outcome> ...`. Exit status:
#   0        deployed
#   2        refused before anything changed (usage, a missing image, an unusable .env)
#   3        another deployment is running (lock held); nothing changed
#   124      the new API did not report healthy in time (rolled back)
#   125      the new API reported unhealthy (rolled back)
#   130/143  interrupted (the configured image is put back)
#   other    the unchanged exit status of the step that failed: backup, migration or container start
set -uo pipefail
cd "$(dirname "$0")" || exit 1

SERVICE=chordially-api
CONTAINER=chordially-api
DB_CONTAINER=chordially-postgres
ENV_FILE=.env
LOCK_DIR=.deploy.lock
HISTORY=deploy-history.log
HEALTH_TIMEOUT=${DEPLOY_HEALTH_TIMEOUT:-150}
HEALTH_INTERVAL=${DEPLOY_HEALTH_INTERVAL:-5}

usage() {
  echo "usage: deploy.sh <image> [--apply-migrations]" >&2
  exit 2
}
[[ $# -ge 1 && $# -le 2 ]] || usage
NEW_IMAGE=$1
APPLY_MIGRATIONS=no
if [[ $# -eq 2 ]]; then
  [[ "$2" == "--apply-migrations" ]] || usage
  APPLY_MIGRATIONS=yes
fi
if [[ ! "$NEW_IMAGE" =~ ^[A-Za-z0-9][A-Za-z0-9._/:@-]*$ ]]; then
  echo "deploy: not an image reference: $NEW_IMAGE" >&2
  exit 2
fi
# New deployments name an image by digest: this repository's GHCR image as repository@sha256:<64 hex digits>. Any other
# reference must be an image already on the host, named without a registry path (an explicit tag other than `latest`, or
# a digest); it is never pulled.
GHCR_IMAGE=ghcr.io/inchordsync/chordially-api
immutable_image() {
  local ref=$1 tag
  # Anything with a registry or repository path must be this repository's GHCR image by digest.
  if [[ "$ref" == */* ]]; then
    [[ "$ref" =~ ^ghcr\.io/inchordsync/chordially-api@sha256:[0-9a-f]{64}$ ]]
    return
  fi
  [[ "$ref" == *@sha256:* ]] && return 0
  [[ "$ref" == *:* ]] || return 1
  tag=${ref##*:}
  [[ -n "$tag" && "$tag" != latest ]]
}
if ! immutable_image "$NEW_IMAGE"; then
  echo "deploy: $NEW_IMAGE is not an immutable image reference: use $GHCR_IMAGE@sha256:<64 hex digits> (a tag, even a commit SHA, can be moved; never latest)" >&2
  exit 2
fi

log() { echo "deploy: $*" >&2; }

# --- One deployment at a time ---------------------------------------------------------------------------------------
# mkdir is atomic: exactly one process creates the directory. A lock left behind by a killed process (kill -9, power
# loss) is removed by hand after checking that no deployment is running: rm -r .deploy.lock
if ! mkdir "$LOCK_DIR" 2> /dev/null; then
  log "another deployment holds $LOCK_DIR (pid $(cat "$LOCK_DIR/pid" 2> /dev/null || echo unknown)); nothing changed"
  echo "deploy: RESULT=locked"
  exit 3
fi
echo $$ > "$LOCK_DIR/pid"
release_lock() { [[ "$(cat "$LOCK_DIR/pid" 2> /dev/null)" == "$$" ]] && rm -rf -- "$LOCK_DIR"; }

# idle -> image_written (.env names the new image) -> api_replaced (new container started) -> finished
STATE=idle
PREVIOUS_IMAGE=
MIGRATIONS_BEFORE=
HANDLING=no

configured_image() { sed -n 's/^CHORDIALLY_API_IMAGE=//p' "$ENV_FILE"; }

# Rewrites only the image line, atomically, and only while .env still names the image this run expects to replace:
# a concurrent edit by someone else is never overwritten.
set_image() {
  local expect=$1 image=$2 current tmp
  current=$(configured_image)
  if [[ "$current" != "$expect" ]]; then
    log ".env names '$current', not '$expect' as expected: it was changed by someone else and is left as it is"
    return 1
  fi
  tmp=$(mktemp "$ENV_FILE.XXXXXX") || return 1
  if ! sed "s|^CHORDIALLY_API_IMAGE=.*|CHORDIALLY_API_IMAGE=$image|" "$ENV_FILE" > "$tmp" || ! mv "$tmp" "$ENV_FILE"; then
    rm -f -- "$tmp"
    return 1
  fi
}

applied_migrations() {
  docker exec "$DB_CONTAINER" psql -U chordially -d chordially -Atc \
    "select count(*) from _prisma_migrations where finished_at is not null" 2> /dev/null || echo unknown
}

# 0 healthy, 1 unhealthy, 2 not healthy before the timeout
wait_healthy() {
  local status deadline=$((SECONDS + HEALTH_TIMEOUT))
  while :; do
    status=$(docker inspect -f '{{.State.Health.Status}}' "$CONTAINER" 2> /dev/null || echo missing)
    case "$status" in
      healthy) return 0 ;;
      unhealthy) return 1 ;;
    esac
    ((SECONDS >= deadline)) && return 2
    sleep "$HEALTH_INTERVAL"
  done
}

schema_note() {
  [[ "$APPLY_MIGRATIONS" == yes ]] || return 0
  local after
  after=$(applied_migrations)
  if [[ ! "$MIGRATIONS_BEFORE" =~ ^[0-9]+$ || ! "$after" =~ ^[0-9]+$ ]]; then
    log "could not count applied migrations: check _prisma_migrations before relying on the previous image"
  elif ((after > MIGRATIONS_BEFORE)); then
    log "$((after - MIGRATIONS_BEFORE)) migration(s) were applied and are NOT reversed (migrations are forward-only)."
    log "If ${PREVIOUS_IMAGE:-the previous image} cannot run on this schema, restore the pre-deploy dump with restore.sh."
  else
    log "no migration was applied; the schema is unchanged"
  fi
}

finish() {
  local result=$1 code=$2
  STATE=finished
  echo "$(date -u +%FT%TZ) ${PREVIOUS_IMAGE:-none} -> $NEW_IMAGE $result" >> "$HISTORY"
  echo "deploy: RESULT=$result"
  release_lock
  exit "$code"
}

# The new API was started, or its start was attempted, and failed: go back to the previous image.
roll_back() {
  local outcome=$1 code=$2
  HANDLING=yes
  log "$outcome; recent logs of $CONTAINER:"
  docker compose logs --tail 50 "$SERVICE" >&2 || true
  if [[ -z "$PREVIOUS_IMAGE" ]]; then
    log "there is no previous image to return to; $CONTAINER is not serving. Database untouched."
    schema_note
    finish "$outcome rollback=none image=$(configured_image)" "$code"
  fi
  if ! set_image "$NEW_IMAGE" "$PREVIOUS_IMAGE"; then
    schema_note
    finish "$outcome rollback=skipped image=$(configured_image)" "$code"
  fi
  log "returning $CONTAINER to $PREVIOUS_IMAGE"
  if docker compose up -d --no-deps "$SERVICE" && wait_healthy; then
    schema_note
    finish "$outcome rollback=ok image=$PREVIOUS_IMAGE" "$code"
  fi
  log "ROLLBACK FAILED: $PREVIOUS_IMAGE did not become healthy either; $CONTAINER is not serving. Database untouched."
  schema_note
  finish "$outcome rollback=failed image=$PREVIOUS_IMAGE" "$code"
}

on_exit() {
  local code=$?
  if [[ "$STATE" != finished && "$HANDLING" == no ]]; then
    HANDLING=yes
    case "$STATE" in
      image_written)
        log "stopped unexpectedly (status $code) before the API was replaced; restoring the configured image"
        set_image "$NEW_IMAGE" "$PREVIOUS_IMAGE" || true
        schema_note
        STATE=finished
        echo "deploy: RESULT=interrupted image=$(configured_image)"
        ;;
      api_replaced)
        log "stopped unexpectedly (status $code) after the API was replaced; returning to the previous image"
        trap - EXIT
        roll_back interrupted "$code"
        ;;
    esac
  fi
  release_lock
  exit "$code"
}
trap on_exit EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# --- Checks; nothing has changed yet ----------------------------------------------------------------------------------
[[ -f "$ENV_FILE" ]] || { log "$ENV_FILE not found"; finish refused 2; }
if [[ "$(grep -c '^CHORDIALLY_API_IMAGE=' "$ENV_FILE")" != 1 ]]; then
  log "$ENV_FILE must contain exactly one CHORDIALLY_API_IMAGE= line"
  finish refused 2
fi
PREVIOUS_IMAGE=$(configured_image)
# A registry image is pulled before anything is touched, with its own Docker login (never the default one, which other
# applications use); a failed pull changes nothing. The pulled image must carry exactly the requested digest.
if [[ "$NEW_IMAGE" == ghcr.io/* ]]; then
  if ! DOCKER_CONFIG=${DOCKER_CONFIG:-$PWD/docker-config} docker pull "$NEW_IMAGE" >&2; then
    log "could not pull $NEW_IMAGE (not published, or no login in ${DOCKER_CONFIG:-$PWD/docker-config}); nothing changed"
    finish refused 2
  fi
  PULLED_DIGESTS=$(docker image inspect --format '{{range .RepoDigests}}{{println .}}{{end}}' "$NEW_IMAGE" 2> /dev/null || true)
  if ! grep -qxF "$NEW_IMAGE" <<< "$PULLED_DIGESTS"; then
    log "the pulled image does not report the digest $NEW_IMAGE; nothing changed"
    finish refused 2
  fi
fi
if ! docker image inspect "$NEW_IMAGE" > /dev/null 2>&1; then
  log "image $NEW_IMAGE is not on this host; nothing changed"
  finish refused 2
fi
if [[ -n "$PREVIOUS_IMAGE" ]] && ! docker image inspect "$PREVIOUS_IMAGE" > /dev/null 2>&1; then
  log "the previous image $PREVIOUS_IMAGE is not on this host, so a failed deployment could not be rolled back; nothing changed"
  finish refused 2
fi
log "previous: ${PREVIOUS_IMAGE:-none}  new: $NEW_IMAGE  migrations: $APPLY_MIGRATIONS"

./backup.sh pre-deploy
code=$?
if ((code != 0)); then
  log "pre-deploy backup failed (status $code); nothing changed"
  finish backup_failed "$code"
fi

# --- Change -----------------------------------------------------------------------------------------------------------
[[ "$APPLY_MIGRATIONS" == yes ]] && MIGRATIONS_BEFORE=$(applied_migrations)
if ! set_image "$PREVIOUS_IMAGE" "$NEW_IMAGE"; then
  log "could not write $ENV_FILE; nothing changed"
  finish refused 2
fi
STATE=image_written

if [[ "$APPLY_MIGRATIONS" == yes ]]; then
  docker compose run --rm migrate
  code=$?
  if ((code != 0)); then
    HANDLING=yes
    log "migration failed (status $code); $CONTAINER was not replaced and keeps running ${PREVIOUS_IMAGE:-what it ran before}"
    set_image "$NEW_IMAGE" "$PREVIOUS_IMAGE" || true
    schema_note
    finish "migration_failed image=$(configured_image)" "$code"
  fi
fi

STATE=api_replaced
docker compose up -d --no-deps "$SERVICE"
code=$?
((code == 0)) || roll_back start_failed "$code"

wait_healthy
case $? in
  0) ;;
  1) roll_back unhealthy 125 ;;
  *) roll_back health_timeout 124 ;;
esac

if curl -fsS http://127.0.0.1:3100/v1/health/ready >&2; then
  echo >&2
else
  log "warning: the readiness check through 127.0.0.1:3100 failed, although Docker reports the container healthy"
fi
finish "deployed image=$NEW_IMAGE" 0
