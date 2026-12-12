import { Fr } from './exact';
import type { BindableItem } from './content-binding';

/**
 * Independent verification of the Linear Equations unit. Each recipe states the problem as numbers, derives the answer
 * with exact rational arithmetic (never from the content), and says how the correct option must read. The content is
 * then bound to the result by item id. Passing this is machine verification only: no item is reviewed by a person.
 */
export const LINEAR_UNIT_ID = 'mathematics.linear-equations';

const f = (n: number | bigint) => Fr.of(n);

/** Solves ax + b = cx + d exactly. */
export function solveLinear(a: number, b: number, c: number, d: number): Fr {
  const coeff = f(a).sub(f(c));
  if (coeff.eq(0)) throw new Error('not a linear equation in x');
  return f(d).sub(f(b)).div(coeff);
}

const show = (v: Fr) => {
  const n = v.toNumber();
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 10) / 10);
};

interface Recipe {
  /** The value the problem is solved for, derived here from the stated numbers. */
  value: Fr;
  /** How the correct option must read once spaces and dollar signs are removed. */
  option: (v: Fr) => string;
  /** The equation the stem must show, in the content's writing, when the stem is an equation. */
  stem?: string;
}

const RECIPES: Record<string, Recipe> = {
  // x + 7 = 15
  'L1.1': { value: solveLinear(1, 7, 0, 15), option: (v) => `x=${show(v)}`, stem: 'x+7=15' },
  // 3x = 21
  'L1.2': { value: solveLinear(3, 0, 0, 21), option: (v) => `x=${show(v)}`, stem: '3x=21' },
  // 2x - 5 = 9
  'L1.3': { value: solveLinear(2, -5, 0, 9), option: (v) => `x=${show(v)}`, stem: '2x-5=9' },
  // 5x + 2 = 3x + 10
  'L2.1': { value: solveLinear(5, 2, 3, 10), option: (v) => `x=${show(v)}`, stem: '5x+2=3x+10' },
  // 3(x - 2) = 12, expanded: 3x - 6 = 12
  'L2.2': {
    value: solveLinear(3, 3 * -2, 0, 12),
    option: (v) => `x=${show(v)}`,
    stem: '3(x-2)=12',
  },
  // 2(x + 3) = x + 11, expanded: 2x + 6 = x + 11
  'L2.3': {
    value: solveLinear(2, 2 * 3, 1, 11),
    option: (v) => `x=${show(v)}`,
    stem: '2(x+3)=x+11',
  },
  // "multiply by 4, add 3, answer 27": the option is the equation 4x + 3 = 27, and it must have the solution 6.
  'L3.1': { value: solveLinear(4, 3, 0, 27), option: () => '4x+3=27' },
  // 500 + 150k = 2000
  'L3.2': { value: solveLinear(150, 500, 0, 2000), option: (v) => `${show(v)}km` },
  // sister s, Ade 3s: (s + 4) + (3s + 4) = 32, i.e. 4s + 8 = 32
  'L3.3': { value: solveLinear(1 + 3, 4 + 4, 0, 32), option: (v) => `${show(v)}yearsold` },
};

const plain = (tex: string) =>
  tex
    .replace(/\$/g, '')
    .replace(/\\!|\\,|\s+/g, '')
    .replace(/−/g, '-');

/** The correct equation for L3.1 must also be a true model: 4x + 3 = 27 has x = 6, as the lesson says. */
const L31_SOLUTION = 6;

export function verifyLinearBinding(items: BindableItem[]): string[] {
  const problems: string[] = [];
  const byId = new Map(items.map((i) => [i.id, i]));
  for (const [id, r] of Object.entries(RECIPES)) {
    const item = byId.get(id);
    if (!item) {
      problems.push(`${id}: missing from content`);
      continue;
    }
    if (item.responseType !== 'multiple_choice' || !item.choices) {
      problems.push(`${id}: expected multiple choice`);
      continue;
    }
    if (r.stem !== undefined && !plain(item.stem ?? '').includes(r.stem))
      problems.push(
        `${id}: the stem does not show ${r.stem}, the equation the key was derived from`,
      );
    if (id === 'L3.1' && !r.value.eq(L31_SOLUTION))
      problems.push(`${id}: the modelled equation does not give ${L31_SOLUTION}`);
    const want = r.option(r.value);
    const hits = item.choices.filter((c) => plain(c.text) === want);
    const correct = item.choices.filter((c) => c.correct);
    if (hits.length !== 1) problems.push(`${id}: expected exactly one option reading ${want}`);
    else if (correct.length !== 1 || correct[0]!.id !== hits[0]!.id)
      problems.push(
        `${id}: content key ${correct.map((c) => c.id).join(',') || 'none'} disagrees with independent solution ${hits[0]!.id}`,
      );
  }
  for (const item of items) {
    if (!(item.id in RECIPES)) problems.push(`${item.id}: no independent verification`);
    if (item.responseType === 'multiple_choice' && item.choices) {
      const texts = item.choices.map((c) => plain(c.text));
      if (new Set(texts).size !== texts.length)
        problems.push(`${item.id}: two options read the same`);
    }
  }
  return problems;
}
