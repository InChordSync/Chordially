// scripts/verify-published-image.sh against a fake registry (`docker buildx imagetools`) and a fake `gh`. Each case breaks
// exactly one thing that must make the publishing job fail.
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { fileURLToPath } from 'node:url';

const SCRIPT = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  '..',
  'scripts',
  'verify-published-image.sh',
);
const IMAGE = 'ghcr.io/inchordsync/chordially-api';
const REPO = 'InChordSync/Chordially';
const SHA = 'b'.repeat(40);
const SHORT = SHA.slice(0, 7);
const TIP = 'e'.repeat(40);
const D = `sha256:${'c'.repeat(64)}`;
const D2 = `sha256:${'d'.repeat(64)}`;
const OCI = 'application/vnd.oci.image.manifest.v1+json';

const FAKE_DOCKER = `#!/usr/bin/env bash
# docker buildx imagetools inspect <ref> --format <fmt>
ref=$4; fmt=$6
[ -f "$FAKE/registry_error" ] && { cat "$FAKE/registry_error" >&2; exit 1; }
if [[ "$ref" == *@* ]]; then key=digest:\${ref#*@}; else key=tag:\${ref##*:}; fi
if [[ "$fmt" == *Manifest.Digest* ]]; then
  d=$(awk -v k="$key" '$1==k{print $2}' "$FAKE/registry"); [ -n "$d" ] || { echo "ERROR: $ref: not found" >&2; exit 1; }; echo "$d"
elif [[ "$fmt" == *Manifest.MediaType* ]]; then cat "$FAKE/mediatype"
else cat "$FAKE/config.json"; fi
`;
const FAKE_GH = `#!/usr/bin/env bash
echo "$*" >> "$FAKE/gh_calls"
[ -f "$FAKE/attest_error" ] && { cat "$FAKE/attest_error" >&2; exit 1; }
args=" $* "
for need in "attestation verify oci://" "--repo ${REPO} " "--signer-workflow ${REPO}/.github/workflows/publish-image.yml " "--source-ref refs/heads/develop " "--source-digest $(cat "$FAKE/source_digest") " "--deny-self-hosted-runners"; do
  [[ "$args" == *"$need"* || "$*" == *"$need"* ]] || { echo "verifier not called with: $need" >&2; exit 1; }
done
`;

const roots = [];
after(() => roots.forEach((r) => rmSync(r, { recursive: true, force: true })));

const config = (o = {}) =>
  JSON.stringify({
    os: 'linux',
    architecture: 'amd64',
    config: {
      User: 'node',
      Labels: {
        'org.opencontainers.image.revision': SHA,
        'org.opencontainers.image.source': `https://github.com/${REPO}`,
      },
    },
    ...o,
  });

function scenario(change = () => {}) {
  const root = mkdtempSync(join(tmpdir(), 'chordially-verify-'));
  roots.push(root);
  const bin = join(root, 'bin');
  const fake = join(root, 'fake');
  mkdirSync(bin);
  mkdirSync(fake);
  writeFileSync(join(bin, 'docker'), FAKE_DOCKER);
  writeFileSync(join(bin, 'gh'), FAKE_GH);
  for (const f of ['docker', 'gh']) chmodSync(join(bin, f), 0o755);
  const s = {
    registry: `tag:${SHA} ${D}\ntag:${SHORT} ${D}\ndigest:${D} ${D}\n`,
    mediatype: OCI,
    config: config(),
    source_digest: SHA,
    env: { IMAGE, SHA, SHORT, DIGEST: D, SOURCE_DIGEST: SHA, GITHUB_REPOSITORY: REPO },
    files: {},
  };
  change(s);
  writeFileSync(join(fake, 'registry'), s.registry);
  writeFileSync(join(fake, 'mediatype'), s.mediatype);
  writeFileSync(join(fake, 'config.json'), s.config);
  writeFileSync(join(fake, 'source_digest'), s.env.SOURCE_DIGEST);
  for (const [f, v] of Object.entries(s.files)) writeFileSync(join(fake, f), v);
  const r = spawnSync('bash', [SCRIPT], {
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, FAKE: fake, ...s.env },
    encoding: 'utf8',
    timeout: 30_000,
  });
  return {
    code: r.status,
    out: r.stdout,
    err: r.stderr,
    calls: () => readFileSync(join(fake, 'gh_calls'), 'utf8'),
  };
}

function refuses(name, change, message) {
  it(`fails on ${name}`, () => {
    const r = scenario(change);
    assert.notEqual(r.code, 0, 'the job must fail');
    assert.match(r.err, /image verification failed: /);
    assert.match(r.err, message, 'a useful diagnostic');
  });
}

describe('scripts/verify-published-image.sh', () => {
  it('accepts the published image: both tags, the digest, platform, labels, user and the attestation', () => {
    const r = scenario();
    assert.equal(r.code, 0, r.err);
    assert.match(
      r.out,
      new RegExp(`verified: ${IMAGE}@${D} tags=${SHA},${SHORT} linux/amd64 user=node`),
    );
    assert.match(r.calls(), new RegExp(`--source-digest ${SHA}`));
  });

  it('accepts a rebuild of an older commit, whose attestation names the tip the workflow ran at', () => {
    const r = scenario((s) => {
      s.env.SOURCE_DIGEST = TIP;
    });
    assert.equal(r.code, 0, r.err);
    assert.match(r.calls(), new RegExp(`--source-digest ${TIP}`));
  });

  refuses(
    'a missing image',
    (s) => (s.registry = ''),
    /tag b+ cannot be read: ERROR: .* not found/,
  );
  refuses(
    'a missing short tag',
    (s) => (s.registry = `tag:${SHA} ${D}\ndigest:${D} ${D}\n`),
    /tag bbbbbbb cannot be read/,
  );
  refuses(
    'the full tag resolving to another digest',
    (s) => (s.registry = `tag:${SHA} ${D2}\ntag:${SHORT} ${D}\ndigest:${D} ${D}\n`),
    /resolves to 'sha256:d+' but the build pushed/,
  );
  refuses(
    'the short tag resolving to another digest',
    (s) => (s.registry = `tag:${SHA} ${D}\ntag:${SHORT} ${D2}\ndigest:${D} ${D}\n`),
    /tag bbbbbbb resolves to/,
  );
  refuses(
    'an incorrect digest from the build',
    (s) => (s.env.DIGEST = D2),
    /resolves to .* but the build pushed/,
  );
  refuses(
    'an empty digest (the publish produced nothing)',
    (s) => (s.env.DIGEST = ''),
    /no valid digest/,
  );
  refuses('a malformed digest', (s) => (s.env.DIGEST = 'sha256:abc'), /no valid digest/);
  refuses(
    'the wrong repository',
    (s) => (s.env.IMAGE = 'ghcr.io/evil/chordially-api'),
    /expected 'ghcr.io\/inchordsync\/chordially-api'/,
  );
  refuses(
    'a run from another GitHub repository',
    (s) => (s.env.GITHUB_REPOSITORY = 'someone/Chordially'),
    /repository is 'someone\/Chordially'/,
  );
  refuses(
    'a short tag that is not the commit prefix',
    (s) => (s.env.SHORT = 'aaaaaaa'),
    /not derived from one commit/,
  );
  refuses(
    'a platform other than linux/amd64',
    (s) => (s.config = config({ architecture: 'arm64' })),
    /image config does not match: .*arm64/,
  );
  refuses(
    'an image index instead of one manifest',
    (s) => (s.mediatype = 'application/vnd.oci.image.index.v1+json'),
    /manifest type is/,
  );
  refuses(
    'a wrong revision label',
    (s) =>
      (s.config = config({
        config: {
          User: 'node',
          Labels: {
            'org.opencontainers.image.revision': 'a'.repeat(40),
            'org.opencontainers.image.source': `https://github.com/${REPO}`,
          },
        },
      })),
    /image config does not match/,
  );
  refuses(
    'a wrong source label',
    (s) =>
      (s.config = config({
        config: {
          User: 'node',
          Labels: {
            'org.opencontainers.image.revision': SHA,
            'org.opencontainers.image.source': 'https://github.com/evil/x',
          },
        },
      })),
    /image config does not match/,
  );
  refuses(
    'a missing label',
    (s) => (s.config = config({ config: { User: 'node', Labels: {} } })),
    /image config does not match/,
  );
  refuses(
    'a root runtime user',
    (s) =>
      (s.config = config({
        config: {
          User: 'root',
          Labels: {
            'org.opencontainers.image.revision': SHA,
            'org.opencontainers.image.source': `https://github.com/${REPO}`,
          },
        },
      })),
    /image config does not match/,
  );
  refuses(
    'a missing attestation',
    (s) => (s.files.attest_error = 'no attestations found for subject'),
    /attestation for sha256:c+ is missing or invalid.*no attestations found/,
  );
  refuses(
    'an invalid signature',
    (s) =>
      (s.files.attest_error = 'verifying with issuer sigstore.dev: signature verification failed'),
    /signature verification failed/,
  );
  refuses(
    'an attestation whose source is not the expected commit',
    (s) => (s.env.SOURCE_DIGEST = 'not-a-sha'),
    /no valid source digest/,
  );
  refuses(
    'a registry authentication failure',
    (s) => (s.files.registry_error = 'denied: 401 Unauthorized'),
    /cannot be read: denied: 401 Unauthorized/,
  );
});
