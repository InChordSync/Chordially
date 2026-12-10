import { DIFFICULTY_RANK } from '@chordially/contracts';
import type { Difficulty, MasteryState } from '@chordially/contracts';

/**
 * Mastery rules (PRD FR-310 to FR-317; SAD §14.11 rules O-1 to O-5), as a pure function of the
 * evidence log. The same code runs on the server (authoritative) and in the browser (provisional).
 *
 * Spacing is measured by when evidence reached the server (SD-16, Meaning B). Client-claimed times
 * can only withhold credit; they never establish order, spacing or history.
 */

export const DAY_MS = 86_400_000;

export interface EngineAttempt {
  evidenceId: string;
  itemId: string;
  correct: boolean;
  assisted: boolean;
  guessed: boolean;
  difficulty: Difficulty;
  misconceptionId: string | null;
  /** Misconceptions the item's distractors target (used to clear a persistent misconception). */
  targetsMisconceptions: string[];
  receivedAtMs: number;
  /** Order in which the server accepted the batch; records in one batch are co-received. */
  batchSeq: number;
  ingestSeq: number;
  claimedAtMs: number;
  deviceId: string;
  deviceSeq: number;
}

export interface MasteryParams {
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
}

export const DEFAULT_PARAMS: MasteryParams = {
  version: 'mastery-defaults-1',
  spacingMeaning: 'submission_time',
  windowSize: 6,
  windowCorrect: 5,
  windowDistinctItems: 5,
  practisingCorrect: 3,
  repeatDays: 7,
  secureDelayDays: 3,
  misconceptionWindow: 5,
  misconceptionClear: 2,
  reviewIntervalsDays: [3, 10, 30],
};

export type AttemptClass =
  | 'first_certain'
  | 'first_unordered_set'
  | 'unordered_set_member'
  | 'submission_spaced'
  | 'repeat'
  | 'spacing_restricted'
  | 'excluded_assisted'
  | 'excluded_guessed';

export interface ObjectiveSpec {
  id: string;
  highestDifficulty: Difficulty;
}

export interface ObjectiveMastery {
  objectiveId: string;
  state: MasteryState;
  reasonCode: string;
  reason: string;
  qualifyingAttempts: number;
  correctInWindow: number;
  windowSize: number;
  distinctItemsCorrect: number;
  persistentMisconceptions: string[];
  provisionalUpgrade: boolean;
  masteredAtMs: number | null;
  classes: Record<string, AttemptClass>;
}

const RANK: Record<MasteryState, number> = {
  not_started: 0,
  learning: 1,
  needs_review: 2,
  practising: 3,
  mastered: 4,
  secure: 5,
};

interface Contribution {
  attempt: EngineAttempt;
  receivedAtMs: number;
  claimedAtMs: number;
}

/**
 * Locale-independent string order. `localeCompare` follows the runtime's locale (a server under tr-TR, a browser in
 * any language), so two runtimes could break the same tie differently. Identifiers are compared by UTF-16 code unit,
 * which is the same everywhere; for the lower-case UUIDs used as device and evidence ids it gives the same order as
 * before.
 */
const byCodeUnit = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const eligible = (a: EngineAttempt) => !a.assisted && !a.guessed;
const byReceipt = (a: EngineAttempt, b: EngineAttempt) =>
  a.batchSeq - b.batchSeq || a.ingestSeq - b.ingestSeq;

/** O-1: the least favourable member of a set of co-received attempts, or none. */
function leastFavourable(members: EngineAttempt[]): EngineAttempt | null {
  const wrong = members.filter((m) => !m.correct);
  const pool = wrong.length > 0 ? wrong : members;
  return pool.find(eligible) ?? null;
}

interface Replay {
  /** One entry per counted attempt, in receipt order. */
  qualifying: Contribution[];
  /** One entry per item-visit (including assisted or non-counting), for misconception tracking. */
  events: EngineAttempt[];
  classes: Record<string, AttemptClass>;
}

function replay(attempts: EngineAttempt[], p: MasteryParams): Replay {
  const classes: Record<string, AttemptClass> = {};
  const qualifying: Contribution[] = [];
  const events: EngineAttempt[] = [];
  const byItem = new Map<string, EngineAttempt[]>();
  for (const a of [...attempts].sort(byReceipt)) {
    byItem.set(a.itemId, [...(byItem.get(a.itemId) ?? []), a]);
  }
  const repeatMs = p.repeatDays * DAY_MS;

  for (const list of byItem.values()) {
    const groups: EngineAttempt[][] = [];
    for (const a of list) {
      const last = groups[groups.length - 1];
      if (last && last[0] && last[0].batchSeq === a.batchSeq) last.push(a);
      else groups.push([a]);
    }
    groups.forEach((members, k) => {
      const rep = leastFavourable(members);
      const receivedAtMs = Math.min(...members.map((m) => m.receivedAtMs));
      const claimedAtMs = Math.min(...members.map((m) => m.claimedAtMs));
      const later = groups.slice(k + 1).flat();
      const markExcluded = (m: EngineAttempt) => {
        classes[m.evidenceId] = m.assisted ? 'excluded_assisted' : 'excluded_guessed';
      };

      let counts = false;
      if (k === 0) {
        // O-1. Certain only if a single attempt and no later-received attempt claims an earlier time.
        const only = members.length === 1 ? members[0] : undefined;
        const certain = !!only && !later.some((l) => l.claimedAtMs < only.claimedAtMs);
        for (const m of members) {
          if (!eligible(m)) markExcluded(m);
          else classes[m.evidenceId] = certain ? 'first_certain' : 'unordered_set_member';
        }
        if (rep) classes[rep.evidenceId] = certain ? 'first_certain' : 'first_unordered_set';
        counts = !!rep;
      } else {
        // O-2: classify by the server-observed gap since the previous received attempt.
        const previous = groups.slice(0, k).flat();
        const prevReceived = Math.max(...(groups[k - 1] ?? []).map((m) => m.receivedAtMs));
        const gap = receivedAtMs - prevReceived;
        let cls: AttemptClass;
        if (gap < repeatMs) cls = 'repeat';
        else {
          const lastClaimedBefore = Math.max(...previous.map((m) => m.claimedAtMs));
          const claimedGap = claimedAtMs - lastClaimedBefore;
          const lateClaimInside = later.some(
            (l) => l.claimedAtMs > claimedAtMs - repeatMs && l.claimedAtMs <= claimedAtMs,
          );
          cls =
            claimedGap < repeatMs || lateClaimInside ? 'spacing_restricted' : 'submission_spaced';
        }
        for (const m of members) classes[m.evidenceId] = eligible(m) ? cls : excludedClass(m);
        counts = cls === 'submission_spaced' && !!rep;
      }
      if (rep) events.push(rep);
      else if (members[0]) events.push(members[0]);
      if (counts && rep)
        qualifying.push({ attempt: rep, receivedAtMs, claimedAtMs: rep.claimedAtMs });
    });
  }
  qualifying.sort((a, b) => byReceipt(a.attempt, b.attempt));
  events.sort(byReceipt);
  return { qualifying, events, classes };
}

function excludedClass(m: EngineAttempt): AttemptClass {
  return m.assisted ? 'excluded_assisted' : 'excluded_guessed';
}

/** FR-315: the same misconception twice within five attempts, until cleared. */
function persistentMisconceptions(events: EngineAttempt[], p: MasteryParams): string[] {
  const ids = new Set(events.map((e) => e.misconceptionId).filter((m): m is string => !!m));
  const out: string[] = [];
  for (const m of ids) {
    const offenders = events.flatMap((e, i) => (!e.correct && e.misconceptionId === m ? [i] : []));
    let persistentAt = -1;
    for (let n = 1; n < offenders.length; n += 1) {
      const current = offenders[n] as number;
      const before = offenders[n - 1] as number;
      if (current - before < p.misconceptionWindow) persistentAt = current;
    }
    if (persistentAt < 0) continue;
    let run = 0;
    for (const e of events.slice(persistentAt + 1)) {
      if (!e.targetsMisconceptions.includes(m)) continue;
      run = e.correct ? run + 1 : 0;
    }
    if (run < p.misconceptionClear) out.push(m);
  }
  return out.sort();
}

interface Snapshot {
  window: Contribution[];
  mastered: boolean;
  practising: boolean;
  correctInWindow: number;
  distinct: number;
  persistent: string[];
  failed: string[];
}

function snapshot(
  qualifying: Contribution[],
  events: EngineAttempt[],
  objective: ObjectiveSpec,
  p: MasteryParams,
): Snapshot {
  const window = qualifying.slice(-p.windowSize);
  const correct = window.filter((c) => c.attempt.correct);
  const distinct = new Set(correct.map((c) => c.attempt.itemId)).size;
  const top = DIFFICULTY_RANK[objective.highestDifficulty];
  const persistent = persistentMisconceptions(events, p);
  const failed: string[] = [];
  if (correct.length < p.windowCorrect) failed.push('window');
  if (distinct < p.windowDistinctItems) failed.push('variety');
  if (!correct.some((c) => DIFFICULTY_RANK[c.attempt.difficulty] >= top)) failed.push('difficulty');
  if (persistent.length > 0) failed.push('misconception');
  const last = window[window.length - 1];
  if (!last || !last.attempt.correct) failed.push('follow_up');
  return {
    window,
    mastered: failed.length === 0,
    practising:
      correct.length >= p.practisingCorrect &&
      correct.some((c) => DIFFICULTY_RANK[c.attempt.difficulty] >= DIFFICULTY_RANK.intermediate),
    correctInWindow: correct.length,
    distinct,
    persistent,
    failed,
  };
}

function evaluateOrder(
  attempts: EngineAttempt[],
  objective: ObjectiveSpec,
  p: MasteryParams,
  asOfMs: number,
): ObjectiveMastery {
  const { qualifying, events, classes } = replay(attempts, p);
  const empty = {
    objectiveId: objective.id,
    qualifyingAttempts: qualifying.length,
    windowSize: p.windowSize,
    provisionalUpgrade: false,
    classes,
  };
  if (attempts.length === 0) {
    return {
      ...empty,
      state: 'not_started',
      reasonCode: 'no_attempts',
      reason: 'You have not tried this yet.',
      correctInWindow: 0,
      distinctItemsCorrect: 0,
      persistentMisconceptions: [],
      masteredAtMs: null,
    };
  }

  // Replay history: when did the current Mastered streak begin, and was Mastered ever reached?
  let everMastered = false;
  let masteredIndex = -1;
  let wasMastered = false;
  for (let n = 1; n <= qualifying.length; n += 1) {
    const upto = qualifying.slice(0, n);
    const last = (upto[n - 1] as Contribution).attempt;
    const snap = snapshot(
      upto,
      events.filter((e) => byReceipt(e, last) <= 0),
      objective,
      p,
    );
    if (snap.mastered && !wasMastered) masteredIndex = n - 1;
    if (snap.mastered) everMastered = true;
    wasMastered = snap.mastered;
  }
  const masteredAtMs: number | null =
    wasMastered && masteredIndex >= 0
      ? (qualifying[masteredIndex] as Contribution).receivedAtMs
      : null;
  const now = snapshot(qualifying, events, objective, p);
  const base = {
    ...empty,
    correctInWindow: now.correctInWindow,
    distinctItemsCorrect: now.distinct,
    persistentMisconceptions: now.persistent,
    masteredAtMs,
  };

  if (!now.mastered) {
    if (everMastered) {
      return {
        ...base,
        state: 'needs_review',
        reasonCode: 'lapsed',
        reason: 'You had mastered this, but recent answers show it needs another look.',
      };
    }
    if (now.persistent.length > 0 && now.correctInWindow >= p.windowCorrect) {
      return {
        ...base,
        state: 'practising',
        reasonCode: 'misconception_blocks',
        reason:
          'The same mistake has come up twice. Two correct answers on questions that target it will clear it.',
      };
    }
    if (now.practising) {
      return {
        ...base,
        state: 'practising',
        reasonCode: 'practising',
        reason: `${now.correctInWindow} of your last ${now.window.length} counted answers were correct. Mastered needs ${p.windowCorrect} of ${p.windowSize}, across ${p.windowDistinctItems} different questions, including one at the hardest level.`,
      };
    }
    return {
      ...base,
      state: 'learning',
      reasonCode: 'learning',
      reason:
        'You are getting started. Counted answers build your progress; hints, guesses and repeats do not count.',
    };
  }

  // Mastered. Check delayed checks (Secure) and the review schedule.
  const mastery = qualifying[masteredIndex] as Contribution;
  let due = mastery.receivedAtMs + (p.reviewIntervalsDays[0] ?? 3) * DAY_MS;
  let checks = 0;
  let pending = false;
  for (const c of qualifying.slice(masteredIndex + 1)) {
    if (!c.attempt.correct) continue;
    const submissionGap = c.receivedAtMs - mastery.receivedAtMs;
    if (submissionGap < p.secureDelayDays * DAY_MS) {
      pending = true;
      continue;
    }
    // O-4: the claimed interval must not contradict the submission spacing.
    if (c.claimedAtMs - mastery.claimedAtMs < p.secureDelayDays * DAY_MS) continue;
    if (c.receivedAtMs >= due) {
      checks += 1;
      const interval =
        p.reviewIntervalsDays[Math.min(checks, p.reviewIntervalsDays.length - 1)] ?? 30;
      due = c.receivedAtMs + interval * DAY_MS;
    }
  }
  if (asOfMs > due) {
    return {
      ...base,
      state: 'needs_review',
      reasonCode: 'review_due',
      reason:
        'A review check is due. Answer a question you have not seen recently to keep this fresh.',
    };
  }
  if (checks > 0) {
    return {
      ...base,
      state: 'secure',
      reasonCode: 'secure_submission_spaced',
      reason: `Secure: your delayed check reached Chordially at least ${p.secureDelayDays} days after the answers that made this Mastered. Spacing is based on when answers reached Chordially.`,
    };
  }
  return {
    ...base,
    state: 'mastered',
    reasonCode: pending ? 'secure_pending' : 'mastered',
    reason: pending
      ? 'Mastered. Your delayed check is waiting: Secure counts from when the check reaches Chordially, at least 3 days after Mastered.'
      : `Mastered: at least ${p.windowCorrect} of your last ${p.windowSize} counted answers were correct on ${p.windowDistinctItems}+ different questions, including the hardest level.`,
  };
}

/**
 * Authoritative evaluation (O-3): the lower of the state from receipt order (least favourable
 * within a batch) and the state from claimed order. A higher state supported only by claimed
 * order is reported as a provisional upgrade.
 */
export function evaluateObjective(
  attempts: EngineAttempt[],
  objective: ObjectiveSpec,
  asOfMs: number,
  params: MasteryParams = DEFAULT_PARAMS,
): ObjectiveMastery {
  const receipt = evaluateOrder(attempts, objective, params, asOfMs);
  const sortedClaim = [...attempts].sort(
    (a, b) =>
      a.claimedAtMs - b.claimedAtMs ||
      byCodeUnit(a.deviceId, b.deviceId) ||
      a.deviceSeq - b.deviceSeq ||
      byCodeUnit(a.evidenceId, b.evidenceId),
  );
  const claimedView = sortedClaim.map((a, i) => ({
    ...a,
    batchSeq: i + 1,
    ingestSeq: i + 1,
    receivedAtMs: a.claimedAtMs,
  }));
  const claimed = evaluateOrder(claimedView, objective, params, asOfMs);
  const lower = RANK[claimed.state] < RANK[receipt.state] ? claimed : receipt;
  return {
    ...lower,
    classes: receipt.classes,
    provisionalUpgrade: RANK[claimed.state] > RANK[receipt.state],
  };
}

/** Provisional, on-device evaluation: each answer is its own batch, in the learner's own order. */
export function evaluateLocal(
  attempts: Omit<EngineAttempt, 'batchSeq' | 'ingestSeq' | 'receivedAtMs'>[],
  objective: ObjectiveSpec,
  asOfMs: number,
  params: MasteryParams = DEFAULT_PARAMS,
): ObjectiveMastery {
  const ordered = [...attempts].sort(
    (a, b) => a.claimedAtMs - b.claimedAtMs || a.deviceSeq - b.deviceSeq,
  );
  const view = ordered.map((a, i) => ({
    ...a,
    batchSeq: i + 1,
    ingestSeq: i + 1,
    receivedAtMs: a.claimedAtMs,
  }));
  return evaluateOrder(view, objective, params, asOfMs);
}

export function countByState(items: { state: MasteryState }[]): Record<MasteryState, number> {
  const counts: Record<MasteryState, number> = {
    not_started: 0,
    learning: 0,
    practising: 0,
    mastered: 0,
    secure: 0,
    needs_review: 0,
  };
  for (const i of items) counts[i.state] += 1;
  return counts;
}
