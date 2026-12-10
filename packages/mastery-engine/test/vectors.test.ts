import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as engine from '../src';
import { runVector, VECTORS } from './vectors';

const FILE = join(__dirname, 'vectors.expected.json');

/**
 * The Node run of the shared vectors. `UPDATE_VECTORS=1` re-records the expected outputs, which is only right after a
 * deliberate, reviewed change to the mastery rules; the browser runs (`pnpm test:browser`) compare against this file.
 */
describe('shared mastery vectors (Node)', () => {
  const actual = VECTORS.map((v) => ({ name: v.name, output: runVector(engine, v) }));
  if (process.env['UPDATE_VECTORS'] === '1')
    writeFileSync(FILE, `${JSON.stringify(actual, null, 2)}\n`);
  const expected = JSON.parse(readFileSync(FILE, 'utf8')) as { name: string; output: string }[];

  it('has one recorded output per vector, by name', () => {
    expect(expected.map((e) => e.name)).toEqual(VECTORS.map((v) => v.name));
    expect(new Set(expected.map((e) => e.name)).size).toBe(expected.length);
  });

  it.each(actual.map((a, i) => [a.name, i] as const))('%s', (_name, i) => {
    expect(actual[i]?.output).toBe(expected[i]?.output);
  });

  it('covers every mastery state and both evaluation modes', () => {
    const states = new Set(expected.map((e) => (JSON.parse(e.output) as { state: string }).state));
    expect([...states].sort()).toEqual(
      ['learning', 'mastered', 'needs_review', 'not_started', 'practising', 'secure'].sort(),
    );
    expect(new Set(VECTORS.map((v) => v.mode))).toEqual(new Set(['objective', 'local']));
  });

  it('gives the same output whatever the process locale', () => {
    const ties = VECTORS.find((v) => v.name.startsWith('claimed-time ties'));
    expect(ties).toBeDefined();
    const original = String.prototype.localeCompare;
    try {
      // Simulate a runtime whose collation reverses every comparison; the engine must not consult it.
      String.prototype.localeCompare = function (this: string, other: string) {
        return -original.call(this, other);
      };
      for (const v of VECTORS) expect(runVector(engine, v), v.name).toBe(runVector(engine, v));
      expect(runVector(engine, ties!)).toBe(expected.find((e) => e.name === ties!.name)?.output);
    } finally {
      String.prototype.localeCompare = original;
    }
  });
});
