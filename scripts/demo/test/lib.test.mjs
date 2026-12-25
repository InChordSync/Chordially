import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { ROOT, assertDemoDatabase, loadSecrets, readConfig, totpCode } from '../lib.mjs';
import { UNITS, prepareContent } from '../content.mjs';

const dir = mkdtempSync(join(tmpdir(), 'demo-'));
after(() => rmSync(dir, { recursive: true, force: true }));

test('secrets are generated once, kept private and never rotated', () => {
  const file = join(dir, 'secrets.json');
  const first = loadSecrets(file);
  assert.deepEqual(loadSecrets(file), first);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  const passwords = Object.values(first.passwords);
  assert.equal(new Set(passwords).size, 5);
  assert.ok(passwords.every((p) => p.length >= 20));
});

test('only the loopback demo database is accepted', () => {
  assertDemoDatabase('postgresql://chordially_demo:x@127.0.0.1:55432/chordially_demo', {});
  for (const url of [
    'postgresql://chordially_demo:x@db.example.com:5432/chordially_demo',
    'postgresql://chordially:x@127.0.0.1:5432/chordially',
    'postgresql://verify:x@127.0.0.1:55499/demo',
  ])
    assert.throws(() => assertDemoDatabase(url, {}), /Refusing/);
  assert.throws(
    () =>
      assertDemoDatabase('postgresql://chordially_demo:x@127.0.0.1/chordially_demo', {
        NODE_ENV: 'production',
      }),
    /production/,
  );
});

test('configuration reads only known keys and rejects a bad port', () => {
  const file = join(dir, 'env');
  writeFileSync(file, 'DEMO_API_PORT=3400\nDATABASE_URL=postgresql://elsewhere\n');
  const config = readConfig(file);
  assert.equal(config.DEMO_API_PORT, '3400');
  assert.equal(config.DATABASE_URL, undefined);
  writeFileSync(file, 'DEMO_WEB_PORT=80\n');
  assert.throws(() => readConfig(file), /port/);
});

test('one-time codes match the RFC 6238 vectors', () => {
  const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
  assert.equal(totpCode(secret, 59_000), '287082');
  assert.equal(totpCode(secret, 1111111109_000), '081804');
});

test('the demo publishes the two paid subjects with two units each, plus one free', () => {
  prepareContent(join(dir, 'content'));
  const titles = UNITS.map(
    (u) => JSON.parse(readFileSync(join(dir, 'content', u.unitId, 'unit.json'), 'utf8')).title,
  );
  assert.deepEqual(titles, [
    'Algebra Basics',
    'Fractions and Decimals',
    'Introduction to Matter',
    'Atomic Structure',
    'Reading comprehension',
  ]);
});

test('the example configuration holds no secret, and local files are ignored', () => {
  assert.doesNotMatch(
    readFileSync(join(ROOT, '.env.demo.example'), 'utf8'),
    /\bS[A-Z2-7]{55}\b|SECRET=|PASSWORD=/,
  );
  const ignored = execFileSync(
    'git',
    ['check-ignore', '.local/demo-credentials.txt', '.env.demo.local'],
    { cwd: ROOT, encoding: 'utf8' },
  );
  assert.equal(ignored.trim().split('\n').length, 2);
});
