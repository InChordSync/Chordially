import {
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
  mkdirSync,
  appendFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  buildDigest,
  checkTrustRoots,
  embeddedKeys,
  promote,
  provenance,
  stage,
  verifyProvenance,
  verifyStaged,
} from '../../../scripts/release-integrity.mjs';

const repoRoot = join(__dirname, '../../..');
const dirs: string[] = [];
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), 'release-'));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function build(files: Record<string, string>) {
  const dir = tmp();
  for (const [name, body] of Object.entries(files)) {
    mkdirSync(join(dir, name, '..'), { recursive: true });
    writeFileSync(join(dir, name), body);
  }
  return dir;
}

const record = (dir: string, commit = 'abc123') =>
  provenance({
    builds: [{ name: 'web', dir }],
    commit,
    ref: 'refs/heads/develop',
    repository: 'https://github.com/example/repo',
    runId: '42',
    runAttempt: '1',
    lockfile: 'f'.repeat(64),
    node: 'v22.0.0',
  });

describe('build provenance (R0-B)', () => {
  it('records each build by the digest of all its files, with the source commit and lockfile', () => {
    const dir = build({ 'index.html': '<html>', 'assets/app.js': 'x()' });
    const r = record(dir);
    expect(r._type).toBe('https://in-toto.io/Statement/v1');
    expect(r.predicateType).toBe('https://slsa.dev/provenance/v1');
    expect(r.subject).toEqual([{ name: 'web', digest: { sha256: buildDigest(dir) } }]);
    expect(r.predicate.buildDefinition.externalParameters.commit).toBe('abc123');
    expect(JSON.stringify(r)).toContain('f'.repeat(64));
    expect(verifyProvenance(r, [{ name: 'web', dir }], { commit: 'abc123' })).toEqual([]);
  });

  it('fails when a file changes, appears or goes missing, or the commit differs', () => {
    const dir = build({ 'index.html': '<html>', 'assets/app.js': 'x()' });
    const r = record(dir);
    expect(verifyProvenance(r, [{ name: 'web', dir }], { commit: 'other' })).toEqual([
      'built from abc123, expected other',
    ]);
    appendFileSync(join(dir, 'assets/app.js'), ';evil()');
    expect(verifyProvenance(r, [{ name: 'web', dir }])).toEqual(['digest differs: web']);
    const extra = build({ 'index.html': '<html>', 'assets/app.js': 'x()', 'x.js': '' });
    expect(verifyProvenance(r, [{ name: 'web', dir: extra }])).toEqual(['digest differs: web']);
    expect(verifyProvenance(r, [{ name: 'api', dir }])).toEqual(['no subject named api']);
    expect(verifyProvenance({}, [])).toEqual(['not an in-toto statement', 'not SLSA provenance']);
  });
});

describe('immutable release paths (R0-B)', () => {
  it('stages each build once at its own path, and refuses to overwrite it', () => {
    const root = tmp();
    const dir = build({ 'index.html': 'v1' });
    const staged = stage(dir, root, 'b-1');
    expect(staged.digest).toBe(buildDigest(dir));
    expect(verifyStaged(root, 'b-1')).toEqual([]);
    const changed = build({ 'index.html': 'v1-modified' });
    expect(() => stage(changed, root, 'b-1')).toThrow(/immutable/);
    expect(readFileSync(join(root, 'b-1/files/index.html'), 'utf8')).toBe('v1');
    expect(() => stage(dir, root, '../escape')).toThrow(/invalid build id/);
  });

  it('promotes only a verified release, and rollback is a new recorded promotion', () => {
    const root = tmp();
    stage(build({ 'index.html': 'v1' }), root, 'b-1');
    stage(build({ 'index.html': 'v2' }), root, 'b-2');
    const at = new Date('2026-12-10T00:00:00Z');
    expect(() => promote(root, 'b-1', '')).toThrow(/reason/);
    promote(root, 'b-1', 'first release', at);
    promote(root, 'b-2', 'new release', at);
    const back = promote(root, 'b-1', 'rollback after a bad release', at);
    expect(back.current).toBe('b-1');
    expect(back.history.map((h) => [h.buildId, h.from])).toEqual([
      ['b-1', null],
      ['b-2', 'b-1'],
      ['b-1', 'b-2'],
    ]);
    // A staged release altered after staging cannot go live.
    writeFileSync(join(root, 'b-2/files/index.html'), 'tampered');
    expect(verifyStaged(root, 'b-2')).toEqual(['changed: index.html']);
    expect(() => promote(root, 'b-2', 'try the tampered one')).toThrow(/failed verification/);
    expect(() => promote(root, 'b-9', 'not staged')).toThrow(/not staged/);
  });
});

describe('trust-roots check (R0-B)', () => {
  const pem =
    '-----BEGIN PUBLIC KEY-----\\nMFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEexampleexampleexampleexample\\n-----END PUBLIC KEY-----';
  const jwk =
    '{kty:"EC",crv:"P-256",x:"abcdefghijklmnopqrstuvwxyz012345",y:"ABCDEFGHIJKLMNOPQRSTUVWXYZ012345"}';

  it('finds PEM and JWK public keys embedded in built JavaScript', () => {
    const dir = build({ 'a.js': `const k="${pem}";`, 'b.js': `const j=${jwk};`, 'c.css': pem });
    const keys = embeddedKeys(dir);
    expect(keys).toHaveLength(2);
    expect(keys.some((k) => k.startsWith('pem:'))).toBe(true);
    expect(keys.some((k) => k.startsWith('jwk-ec:'))).toBe(true);
  });

  it('fails on an unreviewed key and on a reviewed key missing from the build', () => {
    const dir = build({ 'a.js': `const k="${pem}";` });
    const [fingerprint] = embeddedKeys(dir);
    const roots = join(tmp(), 'roots.json');
    writeFileSync(roots, JSON.stringify({ keys: [] }));
    expect(checkTrustRoots(dir, roots)).toEqual([`unreviewed key in bundle: ${fingerprint}`]);
    writeFileSync(roots, JSON.stringify({ keys: [{ fingerprint }] }));
    expect(checkTrustRoots(dir, roots)).toEqual([]);
    expect(checkTrustRoots(build({ 'a.js': 'no keys' }), roots)).toEqual([
      `reviewed key missing from bundle: ${fingerprint}`,
    ]);
  });

  it('the reviewed trust-roots file is valid and, before signing exists, trusts no key', () => {
    const roots = JSON.parse(readFileSync(join(repoRoot, 'security/trust-roots.json'), 'utf8')) as {
      keys: unknown[];
    };
    expect(roots.keys).toEqual([]);
  });
});
