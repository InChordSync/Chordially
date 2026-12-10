#!/usr/bin/env node
// Release integrity foundations (R0-B, SAD §16.13.4): build provenance, immutable release paths and the trust-roots
// check. The provenance record is not signed here; a signed attestation belongs with manifest signing (L11).
//
//   node scripts/release-integrity.mjs provenance <out.json> <name>=<dir> [<name>=<dir> ...]
//   node scripts/release-integrity.mjs verify-provenance <provenance.json> <name>=<dir> [...]
//   node scripts/release-integrity.mjs stage <dir> <releases-root> <build-id>
//   node scripts/release-integrity.mjs promote <releases-root> <build-id> <reason>
//   node scripts/release-integrity.mjs trust-roots <bundle-dir> <trust-roots.json>
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { sums, verify } from './release-checksums.mjs';

const sha256 = (data) => createHash('sha256').update(data).digest('hex');
const render = (entries) => `${entries.map(([p, h]) => `${h}  ${p}`).join('\n')}\n`;

/** The digest of a whole build: SHA-256 of its sorted per-file checksum list. */
export function buildDigest(dir) {
  return sha256(render(sums(dir)));
}

/**
 * An in-toto v1 statement with a SLSA v1 provenance predicate. Each subject is one build directory, identified by the
 * digest of its checksum list, so any changed, missing or extra file changes the subject.
 */
export function provenance({ builds, commit, ref, repository, runId, runAttempt, lockfile, node }) {
  return {
    _type: 'https://in-toto.io/Statement/v1',
    subject: builds.map(({ name, dir }) => ({ name, digest: { sha256: buildDigest(dir) } })),
    predicateType: 'https://slsa.dev/provenance/v1',
    predicate: {
      buildDefinition: {
        buildType: 'https://chordially.dev/build/ci@v1',
        externalParameters: { repository, ref, commit },
        internalParameters: { node },
        resolvedDependencies: [
          { uri: `git+${repository}@${ref}`, digest: { gitCommit: commit } },
          ...(lockfile ? [{ uri: 'pnpm-lock.yaml', digest: { sha256: lockfile } }] : []),
        ],
      },
      runDetails: {
        builder: { id: repository ? `${repository}/actions/runs/${runId ?? 'local'}` : 'local' },
        metadata: { invocationId: `${runId ?? 'local'}/${runAttempt ?? '1'}` },
      },
    },
  };
}

/** Problems found when checking build directories against a provenance record; empty when they match. */
export function verifyProvenance(record, builds, expect = {}) {
  const problems = [];
  if (record?._type !== 'https://in-toto.io/Statement/v1')
    problems.push('not an in-toto statement');
  if (record?.predicateType !== 'https://slsa.dev/provenance/v1')
    problems.push('not SLSA provenance');
  const params = record?.predicate?.buildDefinition?.externalParameters ?? {};
  if (expect.commit && params.commit !== expect.commit)
    problems.push(`built from ${params.commit}, expected ${expect.commit}`);
  for (const { name, dir } of builds) {
    const subject = (record?.subject ?? []).find((s) => s.name === name);
    if (!subject) problems.push(`no subject named ${name}`);
    else if (subject.digest?.sha256 !== buildDigest(dir)) problems.push(`digest differs: ${name}`);
  }
  return problems;
}

/**
 * Copies a build to its own path, `<root>/<buildId>/`, with its checksum list. A path is written once: staging the
 * same id again is refused, so a release can never be changed in place. Rolling back re-points to an older id.
 */
export function stage(dir, root, buildId) {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(buildId))
    throw new Error(`invalid build id: ${buildId}`);
  const target = join(root, buildId);
  if (existsSync(target)) throw new Error(`release ${buildId} already exists and is immutable`);
  mkdirSync(root, { recursive: true });
  const tmp = join(root, `.staging-${buildId}-${process.pid}`);
  cpSync(dir, join(tmp, 'files'), { recursive: true });
  writeFileSync(join(tmp, 'SHA256SUMS'), render(sums(join(tmp, 'files'))));
  renameSync(tmp, target);
  return { buildId, path: target, digest: buildDigest(join(target, 'files')) };
}

/** Checks a staged release against the checksum list written when it was staged. */
export function verifyStaged(root, buildId) {
  const target = join(root, buildId);
  if (!existsSync(join(target, 'SHA256SUMS'))) return [`release ${buildId} is not staged`];
  return verify(join(target, 'files'), readFileSync(join(target, 'SHA256SUMS'), 'utf8'));
}

/**
 * Points the live entry at a staged release after verifying it. The pointer keeps its history, so going live and
 * rolling back are both a new, recorded promotion; no release directory is touched.
 */
export function promote(root, buildId, reason, now = new Date()) {
  if (!reason || reason.trim().length < 5)
    throw new Error('a reason of at least 5 characters is required');
  const problems = verifyStaged(root, buildId);
  if (problems.length)
    throw new Error(`release ${buildId} failed verification: ${problems.join('; ')}`);
  const file = join(root, 'current.json');
  const previous = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { history: [] };
  const next = {
    current: buildId,
    history: [
      ...previous.history,
      { buildId, from: previous.current ?? null, at: now.toISOString(), reason: reason.trim() },
    ],
  };
  writeFileSync(`${file}.tmp`, `${JSON.stringify(next, null, 2)}\n`);
  renameSync(`${file}.tmp`, file);
  return next;
}

const PEM = /-----BEGIN PUBLIC KEY-----[A-Za-z0-9+/=\s\\n]+?-----END PUBLIC KEY-----/g;
const JWK_EC =
  /"?kty"?\s*:\s*"EC"[^}]*?"?x"?\s*:\s*"([A-Za-z0-9_-]{20,})"[^}]*?"?y"?\s*:\s*"([A-Za-z0-9_-]{20,})"/g;

/** Every public key embedded in a built bundle's JavaScript, as stable fingerprints. */
export function embeddedKeys(dir) {
  const found = new Set();
  for (const [path] of sums(dir)) {
    if (!/\.(m?js|html)$/.test(path)) continue;
    const text = readFileSync(join(dir, path), 'utf8');
    for (const m of text.matchAll(PEM)) found.add(`pem:${sha256(m[0].replace(/\\n|\s/g, ''))}`);
    for (const m of text.matchAll(JWK_EC)) found.add(`jwk-ec:${sha256(`${m[1]}.${m[2]}`)}`);
  }
  return [...found].sort();
}

/**
 * The trust-roots check: the keys a bundle embeds must be exactly the reviewed set. A key added to the app without a
 * reviewed change to the trust-roots file, or a reviewed key missing from the build, fails the build.
 */
export function checkTrustRoots(dir, rootsFile) {
  const roots = JSON.parse(readFileSync(rootsFile, 'utf8'));
  const reviewed = new Set((roots.keys ?? []).map((k) => k.fingerprint));
  const embedded = embeddedKeys(dir);
  const problems = [];
  for (const k of embedded) if (!reviewed.has(k)) problems.push(`unreviewed key in bundle: ${k}`);
  for (const k of reviewed)
    if (!embedded.includes(k)) problems.push(`reviewed key missing from bundle: ${k}`);
  return problems;
}

const pairs = (args) =>
  args.map((a) => {
    const i = a.indexOf('=');
    if (i < 1) throw new Error(`expected name=dir, got ${a}`);
    return { name: a.slice(0, i), dir: a.slice(i + 1) };
  });

function fail(problems) {
  if (problems.length) {
    console.error(problems.join('\n'));
    process.exit(1);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [mode, ...args] = process.argv.slice(2);
  const env = process.env;
  try {
    if (mode === 'provenance') {
      const [out, ...builds] = args;
      const record = provenance({
        builds: pairs(builds),
        commit: env.GITHUB_SHA ?? 'local',
        ref: env.GITHUB_REF ?? 'local',
        repository: env.GITHUB_REPOSITORY
          ? `${env.GITHUB_SERVER_URL}/${env.GITHUB_REPOSITORY}`
          : '',
        runId: env.GITHUB_RUN_ID,
        runAttempt: env.GITHUB_RUN_ATTEMPT,
        lockfile: existsSync('pnpm-lock.yaml') ? sha256(readFileSync('pnpm-lock.yaml')) : undefined,
        node: process.version,
      });
      writeFileSync(out, `${JSON.stringify(record, null, 2)}\n`);
      console.log(`wrote ${out}`);
    } else if (mode === 'verify-provenance') {
      const [file, ...builds] = args;
      fail(
        verifyProvenance(JSON.parse(readFileSync(file, 'utf8')), pairs(builds), {
          commit: env.GITHUB_SHA,
        }),
      );
      console.log('provenance matches');
    } else if (mode === 'stage') {
      const [dir, root, id] = args;
      console.log(JSON.stringify(stage(dir, root, id)));
    } else if (mode === 'promote') {
      const [root, id, ...reason] = args;
      console.log(JSON.stringify(promote(root, id, reason.join(' '))));
    } else if (mode === 'trust-roots') {
      const [dir, file] = args;
      fail(checkTrustRoots(dir, file));
      console.log('embedded keys match the reviewed trust roots');
    } else {
      console.error('usage: see the header of scripts/release-integrity.mjs');
      process.exit(2);
    }
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    process.exit(1);
  }
}
