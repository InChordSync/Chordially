#!/usr/bin/env node
// Release integrity (R0-B): record a SHA-256 for every file of a build, and verify a build against that record.
//   node scripts/release-checksums.mjs generate <dir> <out-file>
//   node scripts/release-checksums.mjs verify   <dir> <sums-file>
// "verify" fails on a changed, missing or extra file, so a build cannot be altered between CI and release unnoticed.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';

const walk = (dir) =>
  readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });

export function sums(dir) {
  return walk(dir)
    .map((p) => [
      relative(dir, p).split('\\').join('/'),
      createHash('sha256').update(readFileSync(p)).digest('hex'),
    ])
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
}

const render = (entries) => `${entries.map(([p, h]) => `${h}  ${p}`).join('\n')}\n`;

export function verify(dir, text) {
  const expected = new Map(
    text
      .trim()
      .split('\n')
      .filter(Boolean)
      .map((l) => {
        const i = l.indexOf('  ');
        return [l.slice(i + 2), l.slice(0, i)];
      }),
  );
  const actual = new Map(sums(dir));
  const problems = [];
  for (const [p, h] of expected) {
    if (!actual.has(p)) problems.push(`missing: ${p}`);
    else if (actual.get(p) !== h) problems.push(`changed: ${p}`);
  }
  for (const p of actual.keys()) if (!expected.has(p)) problems.push(`unexpected: ${p}`);
  return problems;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [mode, dir, file] = process.argv.slice(2);
  if (!['generate', 'verify'].includes(mode) || !dir || !file) {
    console.error('usage: release-checksums.mjs generate|verify <dir> <file>');
    process.exit(2);
  }
  if (mode === 'generate') {
    writeFileSync(file, render(sums(dir)));
    console.log(`wrote ${file}`);
  } else {
    const problems = verify(dir, readFileSync(file, 'utf8'));
    if (problems.length) {
      console.error(problems.join('\n'));
      process.exit(1);
    }
    console.log('checksums match');
  }
}
