import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PM, P, R, makeHelpers, verifyContentBinding } from '../src';
import type { BindableItem, CheckFn } from '../src';

const dir = join(__dirname, '../../../content/mathematics/quadratic-equations');
const load = (): BindableItem[] => JSON.parse(readFileSync(join(dir, 'items.json'), 'utf8'));

describe('verifier bound to the authored content (AC-R0-1)', () => {
  it('passes on the golden unit as authored', () => {
    expect(verifyContentBinding(load())).toEqual([]);
  });

  it('blocks a corrupted multiple-choice key', () => {
    const items = load();
    const q = items.find((i) => i.id === 'Q2.1')!;
    for (const c of q.choices!) c.correct = c.id === 'b';
    expect(verifyContentBinding(items).join()).toContain('Q2.1: content key b disagrees');
  });

  it('blocks a corrupted numeric key', () => {
    const items = load();
    items.find((i) => i.id === 'Q1.3')!.accepted = [{ value: 6, tolerance: 1e-6 }];
    expect(verifyContentBinding(items).join()).toContain('Q1.3');
  });

  it('blocks a numeric distractor that equals the answer', () => {
    const items = load();
    items.find((i) => i.id === 'Q2.4')!.commonWrong!.push({ value: 1.5, tolerance: 1e-6 });
    expect(verifyContentBinding(items).join()).toContain(
      'Q2.4: a common wrong answer equals the correct answer',
    );
  });

  it('blocks a value-keyed item whose correct option is wrong', () => {
    const items = load();
    const q = items.find((i) => i.id === 'Q3.1')!;
    for (const c of q.choices!) c.correct = c.id === 'a';
    expect(verifyContentBinding(items).join()).toContain('Q3.1');
  });

  it('blocks a distractor that repeats another option', () => {
    const items = load();
    const q = items.find((i) => i.id === 'Q5.1')!;
    q.choices![1]!.text = q.choices![0]!.text;
    expect(verifyContentBinding(items).join()).toContain('two options read the same');
  });

  it('blocks content that is missing an item the verifier covers', () => {
    expect(verifyContentBinding(load().filter((i) => i.id !== 'Q4.5')).join()).toContain(
      'Q4.5: missing from content',
    );
  });
});

describe('mutation tests: corrupted data makes the checks fail', () => {
  const run = (fn: (h: ReturnType<typeof makeHelpers>) => void) => {
    const out: { name: string; pass: boolean }[] = [];
    const check: CheckFn = (name, cond) => out.push({ name, pass: cond });
    fn(makeHelpers(check, {}));
    return out;
  };
  const failing = (r: { name: string; pass: boolean }[]) =>
    r.filter((c) => !c.pass).map((c) => c.name);

  it('control: the true data passes', () => {
    expect(
      failing(
        run((h) =>
          h.mcSolve('T', 1, -5, 6, { A: R(2, 3), B: R(-2, -3), C: R(1, 6), D: R(-1, 6) }, 'A'),
        ),
      ),
    ).toEqual([]);
  });
  it('a wrong key fails', () => {
    expect(
      failing(
        run((h) =>
          h.mcSolve('T', 1, -5, 6, { A: R(2, 3), B: R(-2, -3), C: R(1, 6), D: R(-1, 6) }, 'B'),
        ),
      ).length,
    ).toBeGreaterThan(0);
  });
  it('a distractor that is the true answer fails', () => {
    expect(
      failing(
        run((h) =>
          h.mcSolve('T', 1, -5, 6, { A: R(2, 3), B: R(3, 2), C: R(1, 6), D: R(-1, 6) }, 'A'),
        ),
      ),
    ).toContain('T: B contains no true root');
  });
  it('a distractor that its misconception does not produce fails', () => {
    expect(
      failing(
        run((h) =>
          h.mcSolve('T', 1, -5, 6, { A: R(2, 3), B: R(-2, -4), C: R(1, 6), D: R(-1, 6) }, 'A', [], {
            B: ['M4 negating the roots', R(-2, -3)],
          }),
        ),
      ),
    ).toContain('T: B reproduced by M4 negating the roots');
  });
  it('a wrong polynomial key fails', () => {
    expect(
      failing(run((h) => h.mcPoly('T', { A: P(-10, 3, 1), B: P(-10, -3, 1) }, 'B', [2, -5])))
        .length,
    ).toBeGreaterThan(0);
  });
  it('surd keys are exact: 2±√5 is not 2±√6', () => {
    expect(
      failing(
        run((h) =>
          h.mcSolve(
            'T',
            1,
            -4,
            -1,
            { A: PM(2, 1, 6), B: PM(2, 1, 5), C: PM(1, 1, 5), D: PM(3, 1, 5) },
            'A',
          ),
        ),
      ).length,
    ).toBeGreaterThan(0);
  });
});

import { conformanceProblems } from '@chordially/extension-sdk';
import { mathExtension } from '../src';

describe('maths extension against the SDK contract', () => {
  it('conforms', () => {
    expect(conformanceProblems(mathExtension)).toEqual([]);
  });
});
