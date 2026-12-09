import { describe, expect, it } from 'vitest';
import type { ItemKey } from '@chordially/contracts';
import { mark, markMultipleChoice, markNumeric, parseNumericInput } from '../src';

const mc: Extract<ItemKey, { responseType: 'multiple_choice' }> = {
  itemId: 'Q2.1',
  responseType: 'multiple_choice',
  correctChoiceId: 'a',
  choices: {
    a: { whyHtml: null, misconceptionId: null },
    b: { whyHtml: 'sign copied', misconceptionId: 'M4' },
    c: { whyHtml: null, misconceptionId: 'M5' },
  },
  solutionHtml: null,
  followUp: null,
};
const numeric: Extract<ItemKey, { responseType: 'numeric' }> = {
  itemId: 'Q2.4',
  responseType: 'numeric',
  accepted: [{ value: 1.5, tolerance: 1e-6 }],
  commonWrong: [
    { value: 3, tolerance: 1e-6, misconceptionId: 'M7' },
    { value: 1 / 3, tolerance: 1e-6, misconceptionId: 'M4' },
  ],
  solutionHtml: null,
  followUp: null,
};

describe('parseNumericInput', () => {
  it.each([
    ['3', 3],
    ['-6', -6],
    ['  1.5 ', 1.5],
    ['3/2', 1.5],
    ['-1/3', -1 / 3],
    ['−0.76', -0.76],
    ['x = 3/2', 1.5],
    ['+4', 4],
    ['.5', 0.5],
  ])('parses %j', (input, expected) => {
    expect(parseNumericInput(input)).toBeCloseTo(expected, 9);
  });

  it.each(['', 'abc', '1,5', '3/0', '1/2/3', '--1', '1e3', '2 or 3', '1'.repeat(41)])(
    'rejects %j',
    (input) => {
      expect(parseNumericInput(input)).toBeNull();
    },
  );
});

describe('marking', () => {
  it('marks multiple choice and reports the misconception behind a wrong choice', () => {
    expect(markMultipleChoice(mc, 'a')).toEqual({
      recognised: true,
      correct: true,
      misconceptionId: null,
    });
    expect(markMultipleChoice(mc, 'b')).toEqual({
      recognised: true,
      correct: false,
      misconceptionId: 'M4',
    });
  });

  it('does not recognise a choice that is not on the item', () => {
    expect(markMultipleChoice(mc, 'z')).toEqual({
      recognised: false,
      correct: false,
      misconceptionId: null,
    });
  });

  it('accepts equivalent numeric forms', () => {
    for (const r of ['1.5', '3/2', '6/4', 'x=1.5'])
      expect(markNumeric(numeric, r).correct).toBe(true);
  });

  it('maps a known wrong value to its misconception, and an unknown wrong value to none', () => {
    expect(markNumeric(numeric, '3')).toMatchObject({ correct: false, misconceptionId: 'M7' });
    expect(markNumeric(numeric, '1/3')).toMatchObject({ correct: false, misconceptionId: 'M4' });
    expect(markNumeric(numeric, '7')).toMatchObject({ correct: false, misconceptionId: null });
  });

  it('treats unparseable numeric text as unrecognised rather than wrong', () => {
    expect(markNumeric(numeric, 'two')).toEqual({
      recognised: false,
      correct: false,
      misconceptionId: null,
    });
  });

  it('dispatches on the key type', () => {
    expect(mark(mc, 'a').correct).toBe(true);
    expect(mark(numeric, '3/2').correct).toBe(true);
  });
});
