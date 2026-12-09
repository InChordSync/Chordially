import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { runGoldenVerification } from '../src';

const oracle = join(__dirname, '../oracle/verify_golden_unit_v2.py');

function runOracle(): { name: string; pass: boolean }[] {
  const out = execFileSync('python3', ['-I', oracle], { encoding: 'utf8' });
  return out.split('\n').flatMap((line) => {
    const m = /^(PASS|FAIL) (.*?)(?: {2}\[.*\])?$/.exec(line);
    return m ? [{ name: m[2] as string, pass: m[1] === 'PASS' }] : [];
  });
}

describe('AC-R0-1: TypeScript verifier reproduces the 309 checks of verify_golden_unit_v2.py', () => {
  const ts = runGoldenVerification();
  it('runs at least 309 checks and all pass', () => {
    expect(ts.checks.length).toBeGreaterThanOrEqual(309);
    expect(ts.failed.map((c) => c.name)).toEqual([]);
  });
  it('has the same checks, with the same outcomes, as the Python oracle', () => {
    const py = runOracle();
    expect(py.length).toBe(309);
    expect(py.every((c) => c.pass)).toBe(true);
    const sort = (xs: string[]) => [...xs].sort();
    expect(sort(ts.checks.map((c) => c.name))).toEqual(sort(py.map((c) => c.name)));
  });
});
