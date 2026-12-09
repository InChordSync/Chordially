import { describe, expect, it } from 'vitest';
import type { Difficulty } from '@chordially/contracts';
import { countByState, DAY_MS, DEFAULT_PARAMS, evaluateLocal, evaluateObjective } from '../src';
import type { EngineAttempt } from '../src';

const OBJECTIVE = { id: 'QE2', highestDifficulty: 'challenging' as Difficulty };

let counter = 0;
interface Spec {
  item: string;
  correct?: boolean;
  day?: number;
  claimedDay?: number;
  batch?: number;
  difficulty?: Difficulty;
  assisted?: boolean;
  guessed?: boolean;
  misconception?: string | null;
  targets?: string[];
  device?: string;
}
function att(s: Spec): EngineAttempt {
  counter += 1;
  const day = s.day ?? 0;
  return {
    evidenceId: `e${String(counter).padStart(4, '0')}`,
    itemId: s.item,
    correct: s.correct ?? true,
    assisted: s.assisted ?? false,
    guessed: s.guessed ?? false,
    difficulty: s.difficulty ?? 'intermediate',
    misconceptionId: s.misconception ?? null,
    targetsMisconceptions: s.targets ?? [],
    receivedAtMs: day * DAY_MS + counter,
    batchSeq: s.batch ?? counter,
    ingestSeq: counter,
    claimedAtMs: (s.claimedDay ?? day) * DAY_MS + counter,
    deviceId: s.device ?? 'device-1',
    deviceSeq: counter,
  };
}
const evalAt = (attempts: EngineAttempt[], asOfDay = 0) =>
  evaluateObjective(attempts, OBJECTIVE, asOfDay * DAY_MS + 1_000_000);

/** Six different items; item f is the hardest. Five correct plus one wrong, all received on day 0. */
function sixItems(wrongLast = false): EngineAttempt[] {
  const wrong = () => att({ item: 'w', correct: false, misconception: 'M4' });
  const first = wrongLast ? [] : [wrong()];
  const ok = [
    att({ item: 'a' }),
    att({ item: 'b' }),
    att({ item: 'c' }),
    att({ item: 'd' }),
    att({ item: 'e', difficulty: 'challenging' }),
  ];
  return [...first, ...ok, ...(wrongLast ? [wrong()] : [])];
}

describe('states from evidence', () => {
  it('starts at not_started with no evidence', () => {
    expect(evalAt([]).state).toBe('not_started');
  });

  it('is learning after a first correct answer', () => {
    expect(evalAt([att({ item: 'a' })]).state).toBe('learning');
  });

  it('reaches practising with 3 correct including one at intermediate or above', () => {
    expect(evalAt([att({ item: 'a' }), att({ item: 'b' }), att({ item: 'c' })]).state).toBe(
      'practising',
    );
  });

  it('reaches mastered: 5 of the last 6 correct on 5 different items including the hardest level', () => {
    const result = evalAt(sixItems());
    expect(result.state).toBe('mastered');
    expect(result.correctInWindow).toBe(5);
    expect(result.distinctItemsCorrect).toBe(5);
  });

  it('needs the hardest available difficulty (FR-312 b)', () => {
    const noTop = ['a', 'b', 'c', 'd', 'e'].map((item) => att({ item }));
    expect(evalAt(noTop).state).toBe('practising');
  });

  it('does not count the last attempt being a mistake as a corrected follow-up', () => {
    expect(evalAt(sixItems(true)).state).not.toBe('mastered');
  });

  it('never produces Mastered by repeating one item (AC-G-5)', () => {
    const drill = Array.from({ length: 10 }, (_, i) =>
      att({ item: 'same', day: i, difficulty: 'challenging' }),
    );
    const result = evalAt(drill, 10);
    expect(result.state).toBe('learning');
    expect(result.qualifyingAttempts).toBe(1);
    expect(Object.values(result.classes).filter((c) => c === 'repeat')).toHaveLength(9);
  });

  it('excludes assisted and guessed attempts from the window but keeps them in the log', () => {
    const result = evalAt([
      att({ item: 'a', assisted: true }),
      att({ item: 'b', guessed: true }),
      att({ item: 'c' }),
    ]);
    expect(result.qualifyingAttempts).toBe(1);
    expect(result.classes).toMatchObject({});
    expect(Object.values(result.classes)).toEqual(
      expect.arrayContaining(['excluded_assisted', 'excluded_guessed', 'first_certain']),
    );
  });

  it('uses only the last six qualifying attempts, so old mistakes stop counting', () => {
    const early = [att({ item: 'x1', correct: false }), att({ item: 'x2', correct: false })];
    const later = ['a', 'b', 'c', 'd']
      .map((item) => att({ item }))
      .concat(att({ item: 'e', difficulty: 'challenging' }), att({ item: 'f' }));
    expect(evalAt([...early, ...later]).state).toBe('mastered');
  });
});

describe('persistent misconceptions (FR-315)', () => {
  it('blocks Mastered when the same misconception recurs within 5 attempts', () => {
    const attempts = [
      att({ item: 'w1', correct: false, misconception: 'M16' }),
      att({ item: 'w2', correct: false, misconception: 'M16' }),
      ...['a', 'b', 'c', 'd'].map((item) => att({ item })),
      att({ item: 'e', difficulty: 'challenging' }),
      att({ item: 'f' }),
    ];
    const result = evalAt(attempts);
    expect(result.persistentMisconceptions).toEqual(['M16']);
    expect(result.state).toBe('practising');
    expect(result.reasonCode).toBe('misconception_blocks');
  });

  it('clears after two consecutive correct answers on items that target it', () => {
    const attempts = [
      att({ item: 'w1', correct: false, misconception: 'M16' }),
      att({ item: 'w2', correct: false, misconception: 'M16' }),
      att({ item: 't1', targets: ['M16'] }),
      att({ item: 't2', targets: ['M16'] }),
      ...['a', 'b', 'c'].map((item) => att({ item })),
      att({ item: 'e', difficulty: 'challenging' }),
    ];
    const result = evalAt(attempts);
    expect(result.persistentMisconceptions).toEqual([]);
    expect(result.state).toBe('mastered');
  });

  it('does not treat two mistakes more than 5 attempts apart as persistent', () => {
    const w1 = att({ item: 'w1', correct: false, misconception: 'M4' });
    const filler = ['a', 'b', 'c', 'd', 'e'].map((item) => att({ item }));
    const w2 = att({ item: 'w2', correct: false, misconception: 'M4' });
    const attempts = [w1, ...filler, w2];
    expect(evalAt(attempts).persistentMisconceptions).toEqual([]);
  });
});

describe('first attempts and co-received evidence (O-1)', () => {
  it('counts an unordered first set once, least favourably: any wrong answer makes it wrong', () => {
    const batch = 1;
    const result = evalAt([
      att({ item: 'i1', correct: false, batch, claimedDay: 1, misconception: 'M2' }),
      att({ item: 'i1', correct: true, batch, claimedDay: 1 }),
      att({ item: 'i1', correct: true, batch, claimedDay: 9 }),
    ]);
    expect(result.qualifyingAttempts).toBe(1);
    expect(Object.values(result.classes).sort()).toEqual([
      'first_unordered_set',
      'unordered_set_member',
      'unordered_set_member',
    ]);
    expect(result.correctInWindow).toBe(0);
  });

  it('does not let a late-received attempt claiming an earlier time be a certain first attempt (O-5a)', () => {
    const first = att({ item: 'i1', day: 3, claimedDay: 3 });
    const late = att({ item: 'i1', day: 9, claimedDay: 1 });
    const result = evalAt([first, late], 10);
    expect(result.classes[first.evidenceId]).toBe('first_unordered_set');
  });

  it('is deterministic regardless of input order and batch contents order (replay equality)', () => {
    const attempts = sixItems();
    const forward = evalAt(attempts);
    const shuffled = evalAt([...attempts].reverse());
    expect(shuffled).toEqual(forward);
  });
});

describe('7-day spacing is measured by when evidence reached the server (SD-16)', () => {
  const first = () => att({ item: 'i', day: 0 });

  it('ST-1: reached the server 7 days later, claiming day 7, is submission_spaced and counts', () => {
    const a = first();
    const b = att({ item: 'i', day: 7, claimedDay: 7 });
    const r = evalAt([a, b], 8);
    expect(r.classes[b.evidenceId]).toBe('submission_spaced');
    expect(r.qualifyingAttempts).toBe(2);
  });

  it('ST-1b / ST-4: 7-day receipt gap but a claimed gap of 1 day is spacing_restricted and earns no credit', () => {
    const a = first();
    const b = att({ item: 'i', day: 7, claimedDay: 1 });
    const r = evalAt([a, b], 8);
    expect(r.classes[b.evidenceId]).toBe('spacing_restricted');
    expect(r.qualifyingAttempts).toBe(1);
  });

  it('ST-3: separate batches seconds apart are a repeat however the device times them', () => {
    const a = first();
    const b = att({ item: 'i', day: 0, claimedDay: 7 });
    const r = evalAt([a, b]);
    expect(r.classes[b.evidenceId]).toBe('repeat');
    expect(r.qualifyingAttempts).toBe(1);
  });

  it('a claimed order that contradicts receipt order restricts credit', () => {
    const a = first();
    const b = att({ item: 'i', day: 8, claimedDay: -2 });
    expect(evalAt([a, b], 9).classes[b.evidenceId]).toBe('spacing_restricted');
  });

  it('ST-7: a late claim inside the 7 days before a spaced attempt restricts it', () => {
    const a = first();
    const b = att({ item: 'i', day: 8, claimedDay: 8 });
    const c = att({ item: 'i', day: 9, claimedDay: 5 });
    const r = evalAt([a, b, c], 10);
    expect(r.classes[b.evidenceId]).toBe('spacing_restricted');
    expect(r.classes[c.evidenceId]).toBe('repeat');
  });

  it('ST-5: two genuine answers synced together are co-received, so at most one counts', () => {
    const r = evalAt([
      att({ item: 'i', day: 0, claimedDay: 0, batch: 5 }),
      att({ item: 'i', day: 0, claimedDay: 7, batch: 5 }),
    ]);
    expect(r.qualifyingAttempts).toBe(1);
  });
});

describe('Secure (O-4, FR-312)', () => {
  const mastered = () => sixItems();
  it('is Secure after a correct delayed check received at least 3 days after Mastered', () => {
    const r = evalAt([...mastered(), att({ item: 'delayed', day: 4, claimedDay: 4 })], 5);
    expect(r.state).toBe('secure');
    expect(r.reason).toContain('reached Chordially');
  });

  it('stays Mastered, waiting, when the delayed check reaches the server too soon', () => {
    const r = evalAt([...mastered(), att({ item: 'delayed', day: 1, claimedDay: 1 })], 2);
    expect(r.state).toBe('mastered');
    expect(r.reasonCode).toBe('secure_pending');
  });

  it('does not grant Secure when the claimed interval is shorter than 3 days (secure_restricted)', () => {
    const r = evalAt([...mastered(), att({ item: 'delayed', day: 4, claimedDay: 0 })], 5);
    expect(r.state).not.toBe('secure');
  });

  it('asks for a review once the review is overdue, never forcing it', () => {
    expect(evalAt(mastered(), 2).state).toBe('mastered');
    expect(evalAt(mastered(), 4).state).toBe('needs_review');
  });

  it('goes to needs_review after a mistake following Mastered', () => {
    const r = evalAt([...mastered(), att({ item: 'later', day: 1, correct: false })], 1);
    expect(r.state).toBe('needs_review');
  });
});

describe('ordering: lower of receipt order and claimed order (O-3)', () => {
  it('reports a provisional upgrade when only the claimed order supports a higher state', () => {
    // Receipt order puts the mistake last; claimed order puts it first.
    const attempts = [
      att({ item: 'a', claimedDay: 1 }),
      att({ item: 'b', claimedDay: 1 }),
      att({ item: 'c', claimedDay: 1 }),
      att({ item: 'd', claimedDay: 1 }),
      att({ item: 'e', difficulty: 'challenging', claimedDay: 1 }),
      att({ item: 'w', correct: false, claimedDay: -1 }),
    ];
    const r = evalAt(attempts);
    expect(r.provisionalUpgrade).toBe(true);
    expect(r.state).not.toBe('mastered');
  });

  it('takes the lower state when claimed order is worse than receipt order', () => {
    const attempts = [
      att({ item: 'w', correct: false, claimedDay: 5 }),
      att({ item: 'a', claimedDay: 0 }),
      att({ item: 'b', claimedDay: 0 }),
      att({ item: 'c', claimedDay: 0 }),
      att({ item: 'd', claimedDay: 0 }),
      att({ item: 'e', difficulty: 'challenging', claimedDay: 0 }),
    ];
    const r = evalAt(attempts);
    expect(r.provisionalUpgrade).toBe(false);
    expect(r.state).not.toBe('mastered');
  });
});

describe('local, provisional evaluation', () => {
  it('evaluates on-device attempts in the learner’s own order', () => {
    const attempts = sixItems().map(
      ({ batchSeq: _b, ingestSeq: _i, receivedAtMs: _r, ...rest }) => rest,
    );
    expect(evaluateLocal(attempts, OBJECTIVE, 1_000_000).state).toBe('mastered');
  });
});

describe('summaries (FR-317)', () => {
  it('counts objectives by state, with no averages', () => {
    const counts = countByState([
      { state: 'mastered' },
      { state: 'mastered' },
      { state: 'learning' },
    ]);
    expect(counts).toMatchObject({ mastered: 2, learning: 1, secure: 0 });
  });
  it('uses versioned parameters that name the spacing meaning', () => {
    expect(DEFAULT_PARAMS.spacingMeaning).toBe('submission_time');
    expect(DEFAULT_PARAMS.version).toMatch(/^mastery-defaults-/);
  });
});
