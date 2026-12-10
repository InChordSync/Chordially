#!/usr/bin/env bash
# Installed as /srv/data/stacks/chordially/deploy.sh (from deploy/production/).
#
#   ./deploy.sh <image>                     e.g. ./deploy.sh chordially-api:f56e016
#   ./deploy.sh <image> --apply-migrations  only when the release notes say migrations are included and approved
#
# Records the running image, takes a labelled backup, optionally applies migrations, replaces only the API container,
# and returns to the previous image if the new one does not become healthy. Touches no other stack.
set -euo pipefail
cd "$(dirname "$0")"

NEW_IMAGE=${1:?usage: deploy.sh <image> [--apply-migrations]}
APPLY_MIGRATIONS=${2:-}

docker image inspect "$NEW_IMAGE" > /dev/null # the image must already be built or pulled

PREVIOUS_IMAGE=$(sed -n 's/^CHORDIALLY_API_IMAGE=//p' .env)
echo "previous: ${PREVIOUS_IMAGE:-none}  new: $NEW_IMAGE"
echo "$(date -u +%FT%TZ) $PREVIOUS_IMAGE -> $NEW_IMAGE" >> deploy-history.log

./backup.sh pre-deploy

set_image() { sed "s|^CHORDIALLY_API_IMAGE=.*|CHORDIALLY_API_IMAGE=$1|" .env > .env.next && mv .env.next .env; }
wait_healthy() {
  for _ in $(seq 1 30); do
    case "$(docker inspect -f '{{.State.Health.Status}}' chordially-api 2> /dev/null || echo missing)" in
      healthy) return 0 ;;
      unhealthy) return 1 ;;
    esac
    sleep 5
  done
  return 1
}

set_image "$NEW_IMAGE"
if [[ "$APPLY_MIGRATIONS" == "--apply-migrations" ]]; then
  # Forward-only. The pre-deploy dump above is the way back if a migration must be undone.
  docker compose run --rm migrate
fi
docker compose up -d --no-deps api

if wait_healthy; then
  curl -fsS http://127.0.0.1:3100/v1/health/ready && echo
  echo "deployed $NEW_IMAGE"
else
  echo "new image did not become healthy; returning to $PREVIOUS_IMAGE" >&2
  docker compose logs --tail 50 api >&2 || true
  if [[ -n "$PREVIOUS_IMAGE" ]]; then
    set_image "$PREVIOUS_IMAGE"
    docker compose up -d --no-deps api
    wait_healthy && echo "rolled back to $PREVIOUS_IMAGE" >&2
  fi
  exit 1
fi
