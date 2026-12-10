import { describe, expect, it } from 'vitest';
import {
  buildPack,
  ContentValidationError,
  MIN_ITEMS_PER_OBJECTIVE,
  readinessProblems,
} from '../src';
import type { UnitSource } from '../src';
import { loadUnitSource } from '../src';
import { join } from 'node:path';

const dir = join(__dirname, '../../../content/mathematics/quadratic-equations');
const when = new Date('2026-01-01T00:00:00Z');
const approved = (src: UnitSource): UnitSource => ({
  ...src,
  unit: { ...src.unit, status: 'approved' },
  items: src.items.map((i) => ({ ...i, status: 'approved' })),
});

describe('L9 release readiness (golden unit §9.1, audit H-03)', () => {
  it('uses the spec target: at least 12 items per objective', () => {
    expect(MIN_ITEMS_PER_OBJECTIVE).toBe(12);
  });

  it('the Quadratic Equations unit is complete enough to be reviewed for release', () => {
    expect(readinessProblems(loadUnitSource(dir))).toEqual([]);
  });

  it('refuses to build approved content when an objective has fewer than 12 items', () => {
    const src = loadUnitSource(dir);
    const qe7 = src.items.filter((i) => i.objectiveId === 'QE7' && i.bank === 'main');
    const drop = new Set(qe7.slice(qe7.length - 6).map((i) => i.id));
    const small = { ...src, items: src.items.filter((i) => !drop.has(i.id)) };
    const left = small.items.filter((i) => i.objectiveId === 'QE7').length;
    expect(left).toBeLessThan(12);
    expect(readinessProblems(small)).toContain(
      `objective QE7 has ${left} items; 12 are needed before release`,
    );
    expect(() => buildPack(approved(small), when)).toThrow(ContentValidationError);
    // A draft of any size can still be built for review and the blind solve.
    expect(() => buildPack(small, when)).not.toThrow();
  });

  it('refuses approved content with a wrong option that has no feedback', () => {
    const src = loadUnitSource(dir);
    const item = src.items.find((i) => i.id === 'Q2.6');
    if (item?.responseType !== 'multiple_choice') throw new Error('fixture');
    const wrong = item.choices.find((c) => !c.correct) as { id: string; why: string | null };
    wrong.why = null;
    expect(readinessProblems(src)).toContain(
      `Q2.6/${wrong.id}: a wrong option needs feedback and a misconception`,
    );
    expect(() => buildPack(approved(src), when)).toThrow(/needs feedback/);
  });
});
