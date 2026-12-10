import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  runBankExtensionVerification,
  runGoldenVerification,
  texEquation,
  verifyContentBinding,
} from '../src';
import type { BindableItem } from '../src';

const dir = join(__dirname, '../../../content/mathematics/quadratic-equations');
type Item = BindableItem & { objectiveId: string; bank: string; status: string };
const load = (): Item[] => JSON.parse(readFileSync(join(dir, 'items.json'), 'utf8'));

describe('L9 bank extension: independent verification of the added items', () => {
  const report = runBankExtensionVerification(runGoldenVerification());

  it('derives every key itself, and every check passes', () => {
    expect(report.failed.map((c) => c.name)).toEqual([]);
    expect(report.checks.length).toBeGreaterThan(400);
    const derived = new Set([...Object.keys(report.mcKeys), ...Object.keys(report.numericAnswers)]);
    expect(derived.size).toBe(49);
  });

  it('brings every objective to at least 12 items, all of them still drafts', () => {
    const items = load();
    const per = new Map<string, number>();
    for (const i of items) per.set(i.objectiveId, (per.get(i.objectiveId) ?? 0) + 1);
    for (const [, n] of per) expect(n).toBeGreaterThanOrEqual(12);
    // Machine verification is not review: nothing here is approved by a person.
    expect(items.every((i) => i.status === 'draft')).toBe(true);
  });

  it('formats a stem equation the way the content writes it', () => {
    expect(texEquation(1, -1, -6)).toBe('x^2 - x - 6 = 0');
    expect(texEquation(2, 0, -8)).toBe('2x^2 - 8 = 0');
    expect(texEquation(-1, 1, 0)).toBe('-x^2 + x = 0');
  });
});

describe('the added items are bound to the content', () => {
  it('blocks a corrupted key on an added item', () => {
    const items = load();
    const q = items.find((i) => i.id === 'Q2.6');
    const wrong = q?.choices?.find((c) => !c.correct)?.id;
    for (const c of q?.choices ?? []) c.correct = c.id === wrong;
    expect(verifyContentBinding(items).some((p) => p.startsWith('Q2.6:'))).toBe(true);
  });

  it('blocks a stem that shows a different equation from the one the key was derived from', () => {
    const items = load();
    const q = items.find((i) => i.id === 'Q4.6') as Item;
    q.stem = (q.stem ?? '').replace('x^2 - 5x + 2', 'x^2 - 5x + 3');
    expect(verifyContentBinding(items)).toContain(
      'Q4.6: the stem does not show x^2 - 5x + 2 = 0, the equation the key was derived from',
    );
  });

  it('blocks a wrong numeric answer on an added item', () => {
    const items = load();
    const q = items.find((i) => i.id === 'Q6.9') as Item;
    q.accepted = [{ value: 1, tolerance: 1e-6 }];
    expect(verifyContentBinding(items).some((p) => p.startsWith('Q6.9:'))).toBe(true);
  });

  it('blocks an item no verifier has solved', () => {
    const items = load();
    items.push({ ...(items.find((i) => i.id === 'Q2.6') as Item), id: 'Q2.99' });
    expect(verifyContentBinding(items)).toContain('Q2.99: no independent verification');
  });
});
