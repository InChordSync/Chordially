/**
 * Independent verifier for the Fractions and Decimals unit. Each item's calculation is stated here, apart from the
 * content, and worked out in exact integer arithmetic: a wrong key, or a stem that shows a different calculation,
 * blocks publication.
 */
import type { BindableItem } from './content-binding';

export const FRACTIONS_UNIT_ID = 'mathematics.fractions-and-decimals';

type Fraction = [number, number];
interface Problem {
  /** Text the stem must show, with spacing and `$` removed. */
  shows: string;
  left: Fraction;
  op: '+' | '-' | '*' | '=';
  right?: Fraction;
}

const PROBLEMS: Record<string, Problem> = {
  'F1.1': { shows: '\\frac{1}{4}+\\frac{1}{2}', left: [1, 4], op: '+', right: [1, 2] },
  'F1.2': { shows: '\\frac{3}{5}-\\frac{1}{5}', left: [3, 5], op: '-', right: [1, 5] },
  'F1.3': { shows: '\\frac{2}{3}+\\frac{1}{6}', left: [2, 3], op: '+', right: [1, 6] },
  'F1.4': { shows: '\\frac{7}{10}-\\frac{1}{2}', left: [7, 10], op: '-', right: [1, 2] },
  'F2.1': { shows: '\\frac{3}{8}', left: [3, 8], op: '=' },
  'F2.2': { shows: '0.6', left: [6, 10], op: '=' },
  'F2.3': { shows: '0.3\\times0.4', left: [3, 10], op: '*', right: [4, 10] },
  'F2.4': { shows: '1.5+0.25', left: [15, 10], op: '+', right: [25, 100] },
};

function solve({ left: [a, b], op, right: [c, d] = [0, 1] }: Problem): Fraction {
  if (op === '+') return [a * d + c * b, b * d];
  if (op === '-') return [a * d - c * b, b * d];
  if (op === '*') return [a * c, b * d];
  return [a, b];
}

const plain = (tex: string) => tex.replace(/\$|\s+/g, '');
/** A choice reads as `$\frac{n}{d}$`; anything else is not a fraction. */
const asFraction = (text: string): Fraction | null => {
  const m = /^\\frac\{(\d+)\}\{(\d+)\}$/.exec(plain(text));
  return m ? [Number(m[1]), Number(m[2])] : null;
};
const equal = ([a, b]: Fraction, [c, d]: Fraction) => a * d === c * b;

export function verifyFractionsBinding(items: BindableItem[]): string[] {
  const problems: string[] = [];
  for (const id of Object.keys(PROBLEMS))
    if (!items.some((i) => i.id === id)) problems.push(`${id}: missing from content`);
  for (const item of items) {
    const problem = PROBLEMS[item.id];
    if (!problem) {
      problems.push(`${item.id}: no independent verification`);
      continue;
    }
    if (item.stem !== undefined && !plain(item.stem).includes(problem.shows))
      problems.push(`${item.id}: the stem does not show the calculation the key was derived from`);
    const answer = solve(problem);
    const value = answer[0] / answer[1];
    if (item.responseType === 'numeric') {
      const accepted = item.accepted ?? [];
      if (!accepted.length || accepted.some((a) => Math.abs(a.value - value) > 1e-9))
        problems.push(
          `${item.id}: accepted answers do not match the independent solution ${value}`,
        );
      if ((item.commonWrong ?? []).some((w) => Math.abs(w.value - value) <= w.tolerance + 1e-9))
        problems.push(`${item.id}: a common wrong answer equals the correct answer`);
    } else {
      for (const c of item.choices ?? []) {
        const f = asFraction(c.text);
        if (!f) problems.push(`${item.id}/${c.id}: not a fraction`);
        else if (equal(f, answer) !== c.correct)
          problems.push(`${item.id}/${c.id}: content key disagrees with the independent solution`);
      }
    }
  }
  return problems;
}
