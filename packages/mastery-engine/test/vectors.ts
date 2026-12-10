/**
 * Shared mastery vectors (SAD R0-D): fixed inputs whose outputs the engine must reproduce exactly in Node, Chromium and
 * WebKit. The expected outputs are recorded in `vectors.expected.json` from the Node run; the browser runs compare
 * against the same file, so all three runtimes agree with each other and with the recorded behaviour.
 *
 * This file is plain data and a seeded generator, with no engine import, so the browser harness can bundle it on its
 * own. Every input is JSON-safe: what a runtime receives is exactly what was recorded.
 */
import type { Difficulty } from '@chordially/contracts';

export const DAY = 86_400_000;

export interface VectorAttempt {
  evidenceId: string;
  itemId: string;
  correct: boolean;
  assisted: boolean;
  guessed: boolean;
  difficulty: Difficulty;
  misconceptionId: string | null;
  targetsMisconceptions: string[];
  receivedAtMs: number;
  batchSeq: number;
  ingestSeq: number;
  claimedAtMs: number;
  deviceId: string;
  deviceSeq: number;
}

export interface Vector {
  name: string;
  /** objective: authoritative server evaluation; local: the device's provisional evaluation. */
  mode: 'objective' | 'local';
  objective: { id: string; highestDifficulty: Difficulty };
  asOfMs: number;
  attempts: VectorAttempt[];
  params?: {
    version: string;
    spacingMeaning: 'submission_time';
    windowSize: number;
    windowCorrect: number;
    windowDistinctItems: number;
    practisingCorrect: number;
    repeatDays: number;
    secureDelayDays: number;
    misconceptionWindow: number;
    misconceptionClear: number;
    reviewIntervalsDays: number[];
  };
}

const OBJ = { id: 'OBJ-1', highestDifficulty: 'challenging' as Difficulty };
/** A start time far past 2^31 ms and past 2^32 seconds' worth of ms, to catch any 32-bit or float formatting slip. */
const T0 = 1_893_456_000_000; // 2030-01-01T00:00:00Z

interface Spec {
  item: string;
  correct?: boolean;
  at: number;
  claimed?: number;
  batch?: number;
  difficulty?: Difficulty;
  assisted?: boolean;
  guessed?: boolean;
  misconception?: string | null;
  targets?: string[];
  device?: string;
}

function build(specs: Spec[]): VectorAttempt[] {
  return specs.map((s, i) => ({
    evidenceId: `0190a000-0000-7000-8000-${String(i + 1).padStart(12, '0')}`,
    itemId: s.item,
    correct: s.correct ?? true,
    assisted: s.assisted ?? false,
    guessed: s.guessed ?? false,
    difficulty: s.difficulty ?? 'intermediate',
    misconceptionId: s.misconception ?? null,
    targetsMisconceptions: s.targets ?? [],
    receivedAtMs: s.at,
    batchSeq: s.batch ?? i + 1,
    ingestSeq: i + 1,
    claimedAtMs: s.claimed ?? s.at,
    deviceId: s.device ?? 'device-1',
    deviceSeq: i + 1,
  }));
}

/** Five correct on five items (one challenging) after one wrong: Mastered at the last answer. */
function masteredRun(start: number, step = 60_000): Spec[] {
  return [
    { item: 'w', correct: false, misconception: 'M1', at: start },
    { item: 'a', at: start + step },
    { item: 'b', at: start + 2 * step },
    { item: 'c', at: start + 3 * step },
    { item: 'd', at: start + 4 * step },
    { item: 'e', difficulty: 'challenging', at: start + 5 * step },
  ];
}

function fixed(): Vector[] {
  const v = (name: string, specs: Spec[], asOfMs: number, mode: Vector['mode'] = 'objective') => ({
    name,
    mode,
    objective: OBJ,
    asOfMs,
    attempts: build(specs),
  });
  const run = masteredRun(T0);
  const masteredAt = T0 + 5 * 60_000;
  const later = (ms: number): Spec => ({ item: 'f', at: masteredAt + ms });
  return [
    v('empty log', [], T0),
    v('one correct answer', [{ item: 'a', at: T0 }], T0),
    v(
      'practising needs one at intermediate or above',
      [
        { item: 'a', difficulty: 'easy', at: T0 },
        { item: 'b', difficulty: 'easy', at: T0 + 1 },
        { item: 'c', difficulty: 'easy', at: T0 + 2 },
      ],
      T0 + 3,
    ),
    v('mastered: exactly 5 of the last 6', run, masteredAt + 1),
    v(
      'not mastered: 4 of the last 6',
      [...run.slice(0, 5), { item: 'x', correct: false, at: masteredAt }],
      masteredAt + 1,
    ),
    v(
      'not mastered without the hardest level',
      run.map((s) => ({ ...s, difficulty: 'intermediate' as Difficulty })),
      masteredAt + 1,
    ),
    // Repeat spacing boundary: one millisecond short of 7 days is a repeat; exactly 7 days is spaced.
    v(
      'same item 1 ms short of 7 days is a repeat',
      [
        { item: 'a', at: T0 },
        { item: 'a', at: T0 + 7 * DAY - 1 },
      ],
      T0 + 8 * DAY,
    ),
    v(
      'same item exactly 7 days later is submission spaced',
      [
        { item: 'a', at: T0 },
        { item: 'a', at: T0 + 7 * DAY },
      ],
      T0 + 8 * DAY,
    ),
    v(
      'spaced by receipt but claimed inside 7 days is restricted',
      [
        { item: 'a', at: T0 },
        { item: 'a', at: T0 + 8 * DAY, claimed: T0 + 2 * DAY },
      ],
      T0 + 9 * DAY,
    ),
    // Secure delay boundary: a check 1 ms before 3 days stays pending; exactly 3 days (and on the review date) counts.
    v(
      'check 1 ms short of the secure delay stays pending',
      [...run, later(3 * DAY - 1)],
      masteredAt + 3 * DAY,
    ),
    v(
      'check exactly at the secure delay makes it secure',
      [...run, later(3 * DAY)],
      masteredAt + 3 * DAY + 1,
    ),
    v('review due: exactly at the due time is not yet due', run, masteredAt + 3 * DAY),
    v('review due: 1 ms after the due time', run, masteredAt + 3 * DAY + 1),
    v(
      'secure check whose claimed time contradicts the spacing is ignored',
      [...run, { item: 'f', at: masteredAt + 4 * DAY, claimed: masteredAt + DAY }],
      masteredAt + 4 * DAY + 1,
    ),
    // O-1: co-received first attempts count once, least favourably.
    v(
      'unordered set counts once, least favourably',
      [
        { item: 'a', at: T0, batch: 1 },
        { item: 'a', correct: false, at: T0, batch: 1, misconception: 'M2' },
        { item: 'b', at: T0 + 1, batch: 2 },
      ],
      T0 + 2,
    ),
    v(
      'first attempt uncertain when a later one claims an earlier time',
      [
        { item: 'a', at: T0 + 10, claimed: T0 + 10 },
        { item: 'a', at: T0 + 20, claimed: T0 + 5 },
      ],
      T0 + 30,
    ),
    v(
      'assisted and guessed answers never count',
      [
        { item: 'a', assisted: true, at: T0 },
        { item: 'b', guessed: true, at: T0 + 1 },
        { item: 'c', at: T0 + 2 },
      ],
      T0 + 3,
    ),
    // O-3: a higher state supported only by claimed order is a provisional upgrade, never the reported state.
    v(
      'claimed order can lower the reported state',
      [
        { item: 'a', at: T0 + 6, claimed: T0 + 6 },
        { item: 'b', at: T0 + 5, claimed: T0 + 5 },
        { item: 'c', at: T0 + 4, claimed: T0 + 4 },
        { item: 'd', at: T0 + 3, claimed: T0 + 3 },
        { item: 'e', difficulty: 'challenging', at: T0 + 2, claimed: T0 + 2 },
        { item: 'w', correct: false, misconception: 'M1', at: T0 + 1, claimed: T0 + 7 },
      ],
      T0 + 10,
    ),
    v(
      'a state supported only by claimed order is a provisional upgrade',
      [
        { item: 'a', at: T0 + 1 },
        { item: 'b', at: T0 + 2 },
        { item: 'c', at: T0 + 3 },
        { item: 'd', at: T0 + 4 },
        { item: 'e', difficulty: 'challenging', at: T0 + 5 },
        { item: 'w', correct: false, misconception: 'M1', at: T0 + 6, claimed: T0 },
      ],
      T0 + 10,
    ),
    v(
      'persistent misconception blocks mastery',
      [
        { item: 'w1', correct: false, misconception: 'M3', at: T0 },
        { item: 'w2', correct: false, misconception: 'M3', at: T0 + 1 },
        ...masteredRun(T0 + 2).slice(1),
      ],
      T0 + 100_000_000,
    ),
    v(
      'two correct targeted answers clear a misconception',
      [
        { item: 'w1', correct: false, misconception: 'M3', at: T0 },
        { item: 'w2', correct: false, misconception: 'M3', at: T0 + 1 },
        { item: 't1', targets: ['M3'], at: T0 + 2 },
        { item: 't2', targets: ['M3'], at: T0 + 3 },
        ...masteredRun(T0 + 4).slice(1),
      ],
      T0 + 100_000_000,
    ),
    v(
      'lapsed after mastery is needs review',
      [
        ...run,
        { item: 'x1', correct: false, at: masteredAt + 1 },
        { item: 'x2', correct: false, at: masteredAt + 2 },
      ],
      masteredAt + 3,
    ),
    // Identifier ties: equal claimed times are ordered by device id. Mixed case and dotless/dotted i sort differently
    // under different locales; the engine must order them the same in every runtime.
    v(
      'claimed-time ties across devices with locale-sensitive ids',
      [
        { item: 'a', at: T0, claimed: T0, device: 'device-I' },
        {
          item: 'a',
          correct: false,
          misconception: 'M1',
          at: T0 + 1,
          claimed: T0,
          device: 'device-ı',
        },
        { item: 'a', at: T0 + 2, claimed: T0, device: 'device-i' },
        { item: 'b', at: T0 + 7 * DAY, claimed: T0 + 7 * DAY, device: 'Device-b' },
        { item: 'b', at: T0 + 7 * DAY + 1, claimed: T0 + 7 * DAY, device: 'device-B' },
      ],
      T0 + 8 * DAY,
    ),
    v(
      'unicode and very long item ids',
      [
        { item: 'ítem-ü-𝑥²', at: T0 },
        { item: 'x'.repeat(512), at: T0 + 1 },
      ],
      T0 + 2,
    ),
    v(
      'timestamps near the largest valid date',
      [
        { item: 'a', at: 8_640_000_000_000_000 - 10 * DAY },
        { item: 'a', at: 8_640_000_000_000_000 - DAY },
      ],
      8_640_000_000_000_000,
    ),
    v(
      'local evaluation orders by the learner’s own clock',
      run.slice().reverse(),
      masteredAt + 1,
      'local',
    ),
    {
      ...v('custom parameters change the thresholds', run.slice(1, 4), T0 + 1_000_000),
      params: {
        version: 'vector-params',
        spacingMeaning: 'submission_time',
        windowSize: 3,
        windowCorrect: 3,
        windowDistinctItems: 3,
        practisingCorrect: 2,
        repeatDays: 1,
        secureDelayDays: 1,
        misconceptionWindow: 3,
        misconceptionClear: 1,
        reviewIntervalsDays: [1, 2],
      },
    },
  ];
}

/** mulberry32: a tiny deterministic PRNG, identical in every JavaScript runtime. */
function prng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const DIFFICULTIES: Difficulty[] = ['easy', 'intermediate', 'challenging'];

function randomVectors(count: number): Vector[] {
  const out: Vector[] = [];
  for (let n = 0; n < count; n += 1) {
    const r = prng(1000 + n);
    const pick = <T>(xs: T[]) => xs[Math.floor(r() * xs.length)] as T;
    const size = 1 + Math.floor(r() * 24);
    let at = T0;
    let batch = 0;
    const specs: Spec[] = [];
    for (let i = 0; i < size; i += 1) {
      // Mostly small gaps, sometimes days or weeks, sometimes the same batch as the previous answer.
      const sameBatch = i > 0 && r() < 0.15;
      if (!sameBatch) {
        batch += 1;
        at += pick([1, 1_000, 60_000, DAY, 3 * DAY, 7 * DAY, 7 * DAY - 1, 11 * DAY]);
      }
      const claimed = at + pick([0, 0, 0, -DAY, -8 * DAY, 2 * DAY, -1]);
      const correct = r() < 0.7;
      specs.push({
        item: `item-${Math.floor(r() * 9)}`,
        correct,
        at,
        claimed,
        batch,
        difficulty: pick(DIFFICULTIES),
        assisted: r() < 0.08,
        guessed: r() < 0.06,
        misconception: correct ? null : pick([null, 'M1', 'M2']),
        targets: r() < 0.4 ? [pick(['M1', 'M2'])] : [],
        device: pick(['device-a', 'device-b', 'Device-A']),
      });
    }
    out.push({
      name: `seeded #${n}`,
      mode: r() < 0.8 ? 'objective' : 'local',
      objective: OBJ,
      asOfMs: at + pick([0, DAY, 4 * DAY, 40 * DAY]),
      attempts: build(specs),
    });
  }
  return out;
}

export const VECTORS: Vector[] = [...fixed(), ...randomVectors(150)];

/** The engine functions a runtime exposes to the vectors (the package's own exports, bundled or imported). */
export interface EngineApi {
  evaluateObjective: (...args: never[]) => unknown;
  evaluateLocal: (...args: never[]) => unknown;
}

/**
 * Runs one vector and returns its output as JSON text. The input goes through JSON first, as it would between a
 * device's database, the network and the server, so the run sees exactly the serialised form.
 */
export function runVector(engine: EngineApi, vector: Vector): string {
  const v = JSON.parse(JSON.stringify(vector)) as Vector;
  const call = (v.mode === 'local' ? engine.evaluateLocal : engine.evaluateObjective) as (
    a: unknown,
    o: unknown,
    t: number,
    p?: unknown,
  ) => unknown;
  const result =
    v.mode === 'local'
      ? call(
          v.attempts.map(({ batchSeq: _b, ingestSeq: _i, receivedAtMs: _r, ...rest }) => rest),
          v.objective,
          v.asOfMs,
          v.params,
        )
      : call(v.attempts, v.objective, v.asOfMs, v.params);
  return JSON.stringify(result);
}
