import type { ItemKey } from '@chordially/contracts';

/**
 * Pure marking functions shared by the client (instant feedback, offline) and the server
 * (authoritative re-marking). No I/O, no clocks, no randomness.
 */

export interface MarkResult {
  /** False when the response could not be understood (numeric item typed as non-number). */
  recognised: boolean;
  correct: boolean;
  /** A catalogued misconception the response matches, if any. */
  misconceptionId: string | null;
}

const UNRECOGNISED: MarkResult = { recognised: false, correct: false, misconceptionId: null };

/**
 * Parses what a learner types for a numeric answer: integers, decimals and simple fractions,
 * with an optional leading "x =". Returns null when the text is not a single number.
 * A comma is not accepted as a decimal separator because it is ambiguous in a list of roots.
 */
export function parseNumericInput(raw: string): number | null {
  if (raw.length > 40) return null;
  const text = raw
    .normalize('NFKC')
    .replace(/[−–—]/g, '-')
    .replace(/\s+/g, '')
    .replace(/^[a-z]=/i, '');
  const fraction = /^([+-]?)(\d+)\/(\d+)$/.exec(text);
  if (fraction) {
    const denominator = Number(fraction[3]);
    if (denominator === 0) return null;
    const value = Number(fraction[2]) / denominator;
    return fraction[1] === '-' ? -value : value;
  }
  if (/^[+-]?(\d+(\.\d+)?|\.\d+)$/.test(text)) return Number(text);
  return null;
}

const close = (a: number, b: number, tolerance: number) => Math.abs(a - b) <= tolerance;

export function markMultipleChoice(
  key: Extract<ItemKey, { responseType: 'multiple_choice' }>,
  choiceId: string,
): MarkResult {
  const chosen = key.choices[choiceId];
  if (!chosen) return UNRECOGNISED;
  const correct = choiceId === key.correctChoiceId;
  return { recognised: true, correct, misconceptionId: correct ? null : chosen.misconceptionId };
}

export function markNumeric(
  key: Extract<ItemKey, { responseType: 'numeric' }>,
  raw: string,
): MarkResult {
  const value = parseNumericInput(raw);
  if (value === null) return UNRECOGNISED;
  if (key.accepted.some((a) => close(value, a.value, a.tolerance))) {
    return { recognised: true, correct: true, misconceptionId: null };
  }
  const wrong = key.commonWrong.find((w) => close(value, w.value, w.tolerance));
  return { recognised: true, correct: false, misconceptionId: wrong?.misconceptionId ?? null };
}

export function mark(key: ItemKey, response: string): MarkResult {
  return key.responseType === 'multiple_choice'
    ? markMultipleChoice(key, response)
    : markNumeric(key, response);
}
