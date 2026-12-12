#!/usr/bin/env bash
# Chooses the commit publish-image.yml builds, and refuses unless it is a commit on develop whose CI *push* run on
# develop succeeded. Called by the `verify` job, which holds no package permissions. Everything it reads from the
# triggering event arrives through the environment, never interpolated into this script.
#
#   EVENT                workflow_run | workflow_dispatch
#   GITHUB_REF           ref the workflow runs from (must be refs/heads/develop for workflow_dispatch)
#   GITHUB_SHA           commit the workflow runs at (the develop tip for workflow_run)
#   RUN_SHA RUN_CONCLUSION RUN_EVENT RUN_BRANCH RUN_REPO   the CI run (workflow_run only)
#   INPUT_SHA            the commit asked for (workflow_dispatch only)
#   GITHUB_REPOSITORY, GH_TOKEN, GITHUB_OUTPUT
#   REMOTE_URL           optional; defaults to the repository's clone URL
#
# Writes sha= and short= to $GITHUB_OUTPUT.
set -euo pipefail

REPO=${GITHUB_REPOSITORY:?}
EVENT=${EVENT:?}
die() { echo "publish refused: $*" >&2; exit 1; }

if [[ "$EVENT" == workflow_run ]]; then
  [[ "${RUN_CONCLUSION:-}" == success ]] || die "CI did not succeed (${RUN_CONCLUSION:-unknown})"
  [[ "${RUN_EVENT:-}" == push && "${RUN_BRANCH:-}" == develop && "${RUN_REPO:-}" == "$REPO" ]] \
    || die "only CI runs for a push to develop in $REPO are published (event=${RUN_EVENT:-} branch=${RUN_BRANCH:-} repo=${RUN_REPO:-})"
  SHA=${RUN_SHA:-}
  # The attestation records the commit the workflow runs at (GITHUB_SHA). Building any other commit would make it
  # describe a different source than the image, so a commit that is no longer the tip is left to the run for the tip.
  [[ "$SHA" == "${GITHUB_SHA:-}" ]] || die "$SHA is no longer the tip of develop (${GITHUB_SHA:-unknown}); the tip is published by its own CI run"
elif [[ "$EVENT" == workflow_dispatch ]]; then
  [[ "${GITHUB_REF:-}" == refs/heads/develop ]] || die "run this workflow from develop (it runs from ${GITHUB_REF:-unknown})"
  SHA=${INPUT_SHA:-}
else
  die "unsupported event $EVENT"
fi
[[ "$SHA" =~ ^[0-9a-f]{40}$ ]] || die "'$SHA' is not a full lower-case commit SHA"

# The commit must be on develop: fetch develop's history and require the commit to be reachable from its tip.
git rev-parse --git-dir > /dev/null 2>&1 || git init -q .
URL=${REMOTE_URL:-${GITHUB_SERVER_URL:-https://github.com}/$REPO.git}
git fetch -q --no-tags "$URL" '+refs/heads/develop:refs/remotes/publish-check/develop'
git cat-file -e "$SHA^{commit}" 2> /dev/null || die "$SHA is not on develop (unknown commit)"
git merge-base --is-ancestor "$SHA" refs/remotes/publish-check/develop || die "$SHA is not on develop"

# CI must have succeeded for exactly this commit as a push to develop. A pull_request run proves nothing about it: it
# tests the merge of the pull request, not the commit.
ok=$(gh api "repos/$REPO/actions/workflows/ci.yml/runs?head_sha=$SHA&event=push&branch=develop&status=success&per_page=1" --jq '.total_count')
[[ "$ok" =~ ^[0-9]+$ && "$ok" -ge 1 ]] || die "no successful CI push run on develop for $SHA"

echo "sha=$SHA" >> "$GITHUB_OUTPUT"
echo "short=${SHA:0:7}" >> "$GITHUB_OUTPUT"
echo "publishing $SHA"
