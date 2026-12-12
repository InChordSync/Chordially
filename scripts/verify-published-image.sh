#!/usr/bin/env bash
# Proves, from the registry and from GitHub, that what publish-image.yml pushed is the image it claims to be. A
# successful push is not proof. Fails with a diagnostic on the first assertion that does not hold.
#
#   IMAGE           ghcr.io/inchordsync/chordially-api
#   SHA             the commit that was built (40 characters); the full-SHA tag
#   SHORT           the first seven characters of it; the short-SHA tag
#   DIGEST          the digest the build reported (sha256:...)
#   SOURCE_DIGEST   the commit the workflow ran at (GITHUB_SHA), which the attestation records
#   GITHUB_REPOSITORY, GITHUB_SERVER_URL (optional)
#
# Needs docker (logged in to ghcr.io), gh and jq. Signature, certificate identity and transparency log are checked
# by `gh attestation verify` against GitHub's trusted Sigstore roots.
set -euo pipefail

EXPECTED_IMAGE=ghcr.io/inchordsync/chordially-api
EXPECTED_REPO=InChordSync/Chordially
WORKFLOW=$EXPECTED_REPO/.github/workflows/publish-image.yml

fail() { echo "::error::image verification failed: $*" >&2; echo "image verification failed: $*" >&2; exit 1; }
err=$(mktemp); trap 'rm -f "$err"' EXIT

IMAGE=${IMAGE:-} SHA=${SHA:-} SHORT=${SHORT:-} DIGEST=${DIGEST:-} SOURCE_DIGEST=${SOURCE_DIGEST:-}
[[ "$IMAGE" == "$EXPECTED_IMAGE" ]] || fail "image is '$IMAGE', expected '$EXPECTED_IMAGE'"
[[ "${GITHUB_REPOSITORY:-}" == "$EXPECTED_REPO" ]] || fail "repository is '${GITHUB_REPOSITORY:-}', expected '$EXPECTED_REPO'"
[[ "$SHA" =~ ^[0-9a-f]{40}$ && "$SHORT" == "${SHA:0:7}" ]] || fail "tags are not derived from one commit (sha='$SHA' short='$SHORT')"
[[ "$SOURCE_DIGEST" =~ ^[0-9a-f]{40}$ ]] || fail "no valid source digest for the attestation ('$SOURCE_DIGEST')"
[[ "$DIGEST" =~ ^sha256:[0-9a-f]{64}$ ]] || fail "the build reported no valid digest ('$DIGEST'): nothing was published"

# Both tags exist and resolve to the digest the build pushed.
for tag in "$SHA" "$SHORT"; do
  got=$(docker buildx imagetools inspect "$IMAGE:$tag" --format '{{.Manifest.Digest}}' 2> "$err") \
    || fail "tag $tag cannot be read: $(head -c 300 "$err")"
  [[ "$got" == "$DIGEST" ]] || fail "tag $tag resolves to '$got' but the build pushed '$DIGEST'"
done

# The digest is one single-platform image manifest (not an index) with the expected platform, labels and user.
media=$(docker buildx imagetools inspect "$IMAGE@$DIGEST" --format '{{.Manifest.MediaType}}' 2> "$err") \
  || fail "$IMAGE@$DIGEST cannot be read: $(head -c 300 "$err")"
[[ "$media" == application/vnd.oci.image.manifest.v1+json || "$media" == application/vnd.docker.distribution.manifest.v2+json ]] \
  || fail "manifest type is '$media', expected a single image manifest"
cfg=$(docker buildx imagetools inspect "$IMAGE@$DIGEST" --format '{{json .Image}}' 2> "$err") \
  || fail "image config of $DIGEST cannot be read: $(head -c 300 "$err")"
jq -e --arg sha "$SHA" --arg src "${GITHUB_SERVER_URL:-https://github.com}/$EXPECTED_REPO" '
    .os == "linux" and .architecture == "amd64"
    and .config.Labels["org.opencontainers.image.revision"] == $sha
    and .config.Labels["org.opencontainers.image.source"] == $src
    and .config.User == "node"' <<< "$cfg" > /dev/null \
  || fail "image config does not match: $(jq -c '{os, architecture, user: .config.User, labels: .config.Labels}' <<< "$cfg" 2> /dev/null || echo unreadable)"

# Signed SLSA provenance: signature, Sigstore certificate identity (this workflow, from develop, on GitHub-hosted
# runners), subject digest and source commit.
gh attestation verify "oci://$IMAGE@$DIGEST" --repo "$EXPECTED_REPO" --signer-workflow "$WORKFLOW" \
  --source-ref refs/heads/develop --source-digest "$SOURCE_DIGEST" --deny-self-hosted-runners > /dev/null 2> "$err" \
  || fail "attestation for $DIGEST is missing or invalid, or was not produced by $WORKFLOW from develop at $SOURCE_DIGEST: $(head -c 400 "$err")"

echo "verified: $IMAGE@$DIGEST tags=$SHA,$SHORT linux/amd64 user=node revision=$SHA attestation=signed($SOURCE_DIGEST)"
