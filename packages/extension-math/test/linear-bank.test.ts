import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { mathExtension, solveLinear, verifyLinearBinding, verifyMathUnit } from '../src';
import type { BindableItem } from '../src';

const dir = join(__dirname, '../../../content/mathematics/linear-equations');
const items = (): BindableItem[] => JSON.parse(readFileSync(join(dir, 'items.json'), 'utf8'));

describe('Linear Equations bound to an independent solution', () => {
  it('solves exactly', () => {
    expect(solveLinear(5, 2, 3, 10).toNumber()).toBe(4);
    expect(solveLinear(2, -5, 0, 9).toNumber()).toBe(7);
    expect(() => solveLinear(2, 1, 2, 5)).toThrow();
  });

  it('passes on the unit as authored', () => {
    expect(verifyLinearBinding(items())).toEqual([]);
  });

  it('blocks a corrupted key', () => {
    const list = items();
    for (const c of list.find((i) => i.id === 'L2.1')!.choices!) c.correct = c.id === 'a';
    expect(verifyLinearBinding(list).join()).toContain('L2.1: content key a disagrees');
  });

  it('blocks a stem that no longer shows the solved equation', () => {
    const list = items();
    list.find((i) => i.id === 'L1.3')!.stem = 'Solve $2x - 6 = 9$.';
    expect(verifyLinearBinding(list).join()).toContain('L1.3: the stem does not show');
  });

  it('blocks an item that has no independent solution', () => {
    const list = items();
    list.push({ ...list[0]!, id: 'L9.9' });
    expect(verifyLinearBinding(list).join()).toContain('L9.9: no independent verification');
  });

  it('is chosen by unit id, and any other mathematics unit keeps the quadratic binding', () => {
    expect(
      verifyMathUnit({ unit: { id: 'mathematics.linear-equations' }, items: items() }),
    ).toEqual([]);
    expect(verifyMathUnit({ unit: { id: 'mathematics.other' }, items: [] }).join()).toContain(
      'missing from content',
    );
    expect(mathExtension.contentChecks).toHaveLength(1);
  });
});
