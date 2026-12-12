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
  // Added with the release-sized bank: each states its equation as numbers, then the key is bound by id.
  'L1.4': { value: solveLinear(1, -4, 0, 9), option: (v) => `x=${show(v)}`, stem: 'x-4=9' },
  'L1.5': { value: solveLinear(6, 0, 0, 42), option: (v) => `x=${show(v)}`, stem: '6x=42' },
  'L1.6': { value: solveLinear(3, 0, 0, -18), option: (v) => `x=${show(v)}`, stem: '3x=-18' },
  'L1.7': { value: solveLinear(4, 3, 0, 23), option: (v) => `x=${show(v)}`, stem: '4x+3=23' },
  'L1.8': { value: solveLinear(7, -4, 0, 24), option: (v) => `x=${show(v)}`, stem: '7x-4=24' },
  'L1.9': { value: solveLinear(-1, 12, 0, 5), option: (v) => `x=${show(v)}`, stem: '12-x=5' },
  'L1.10': { value: solveLinear(3, 10, 0, 1), option: (v) => `x=${show(v)}`, stem: '3x+10=1' },
  'L1.11': { value: solveLinear(9, -7, 0, 20), option: (v) => `x=${show(v)}`, stem: '9x-7=20' },
  'L1.12': { value: solveLinear(6, 5, 0, -7), option: (v) => `x=${show(v)}`, stem: '6x+5=-7' },
  'L2.4': { value: solveLinear(6, 1, 2, 13), option: (v) => `x=${show(v)}`, stem: '6x+1=2x+13' },
  'L2.5': { value: solveLinear(4, -5, 1, 10), option: (v) => `x=${show(v)}`, stem: '4x-5=x+10' },
  'L2.6': { value: solveLinear(3, 8, 7, -4), option: (v) => `x=${show(v)}`, stem: '3x+8=7x-4' },
  'L2.7': { value: solveLinear(2, -3, 5, 9), option: (v) => `x=${show(v)}`, stem: '2x-3=5x+9' },
  'L2.8': { value: solveLinear(4, 8, 0, 20), option: (v) => `x=${show(v)}`, stem: '4(x+2)=20' },
  'L2.9': { value: solveLinear(5, -15, 2, 3), option: (v) => `x=${show(v)}`, stem: '5(x-3)=2x+3' },
  'L2.10': {
    value: solveLinear(6, 3, 4, 11),
    option: (v) => `x=${show(v)}`,
    stem: '3(2x+1)=4x+11',
  },
  'L2.11': {
    value: solveLinear(2, 10, 3, -3),
    option: (v) => `x=${show(v)}`,
    stem: '2(x+5)=3(x-1)',
  },
  'L2.12': { value: solveLinear(-2, 9, 0, 3), option: (v) => `x=${show(v)}`, stem: '7-2(x-1)=3' },
  'L3.4': { value: solveLinear(2, -5, 0, 19), option: (v) => `${show(v)}` },
  'L3.5': { value: solveLinear(4, 0, 0, 28), option: (v) => `${show(v)}yearsold` },
  'L3.6': { value: solveLinear(1500, 4000, 0, 13000), option: (v) => `${show(v)}months` },
  'L3.7': { value: solveLinear(4, 6, 0, 30), option: (v) => `${show(v)}cm` },
  'L3.8': { value: solveLinear(3, 3, 0, 48), option: (v) => `${show(v)}` },
  'L3.9': { value: solveLinear(2, 5, 0, 41), option: (v) => `${show(v)}` },
  'L3.10': { value: solveLinear(50, 200, 80, 50), option: (v) => `${show(v)}km` },
  'L3.11': { value: solveLinear(3, 30, 0, 180), option: (v) => `${show(v)}degrees` },
  'L3.12': { value: solveLinear(3, 120, 0, 600), option: (v) => `₦${show(v)}` },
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
