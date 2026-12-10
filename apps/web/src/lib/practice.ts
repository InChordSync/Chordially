import { DIFFICULTY_RANK } from '@chordially/contracts';
import type { PackItem } from '@chordially/contracts';
import type { LoadedPack } from './pack';
import type { PracticeAnswer, PracticeSession } from './learner';
import type { ObjectiveView } from './view';
import type { LocalEvidence } from './db';

export interface AnswerSummary {
  itemId: string;
  correct: boolean;
  at: number;
}

/**
 * Chooses the next Practise item for one objective. Prefers items not yet answered (variety is what
 * Mastered requires), steps difficulty up after a correct answer and down after a mistake, targets a
 * persistent misconception when there is one, and never repeats the item just answered.
 */
export function selectNextItem(
  items: PackItem[],
  history: AnswerSummary[],
  persistentMisconceptions: string[] = [],
): PackItem | undefined {
  const pool = items.filter((i) => i.bank === 'main');
  if (pool.length === 0) return undefined;
  const ordered = [...history].sort((a, b) => a.at - b.at);
  const last = ordered[ordered.length - 1];
  const lastItem = last ? pool.find((i) => i.id === last.itemId) : undefined;
  const target = !lastItem
    ? 1
    : Math.min(3, Math.max(1, DIFFICULTY_RANK[lastItem.difficulty] + (last?.correct ? 1 : -1)));
  const answeredAt = new Map<string, number>();
  for (const h of ordered) answeredAt.set(h.itemId, h.at);

  const candidates = pool.filter((i) => i.id !== last?.itemId);
  const usable = candidates.length > 0 ? candidates : pool;
  const score = (i: PackItem) => {
    const unseen = answeredAt.has(i.id) ? 0 : 1000;
    const targets = i.targetsMisconceptions.some((m) => persistentMisconceptions.includes(m))
      ? 500
      : 0;
    const closeness = -Math.abs(DIFFICULTY_RANK[i.difficulty] - target) * 10;
    const stale = -((answeredAt.get(i.id) ?? 0) / 1e13);
    return unseen + targets + closeness + stale;
  };
  return [...usable].sort((a, b) => score(b) - score(a) || a.id.localeCompare(b.id))[0];
}

// ---------------------------------------------------------------- sessions

export const SESSION_SIZES = [5, 10] as const;

/** Weakest first, so a mixed session spends its first questions where the learner needs them most. */
const STATE_RANK: Record<string, number> = {
  needs_review: 0,
  learning: 1,
  not_started: 2,
  practising: 3,
  mastered: 4,
  secure: 5,
};

export const firstAttempts = (s: Pick<PracticeSession, 'answers'>): PracticeAnswer[] =>
  s.answers.filter((a) => a.attempt === 1);

/** The main-bank questions a set of objectives offers for practice. */
export function questionsFor(pack: LoadedPack, objectiveIds: string[]): PackItem[] {
  const ids = new Set(objectiveIds);
  return [...pack.items.values()].filter((i) => i.bank === 'main' && ids.has(i.objectiveId));
}

/** How many questions a session over these objectives can hold without repeating one. */
export const capacity = (pack: LoadedPack, objectiveIds: string[]) =>
  questionsFor(pack, objectiveIds).length;

/**
 * Chooses the question to show next, or undefined when the session is complete. Mixed sessions rotate through the
 * objectives (weakest first); each question comes from selectNextItem, never repeats one already answered in the
 * session while others remain, and never exposes anything about the answer.
 */
export function chooseNext(
  pack: LoadedPack,
  session: PracticeSession,
  evidence: LocalEvidence[],
  views: Map<string, ObjectiveView>,
): PackItem | undefined {
  const done = firstAttempts(session);
  if (done.length >= session.size) return undefined;
  if (session.fixedItemIds) {
    const id = session.fixedItemIds.find((x) => !done.some((a) => a.itemId === x));
    return id ? pack.items.get(id) : undefined;
  }
  const order = [...session.objectiveIds].sort(
    (a, b) =>
      (STATE_RANK[views.get(a)?.state ?? 'not_started'] ?? 2) -
        (STATE_RANK[views.get(b)?.state ?? 'not_started'] ?? 2) || a.localeCompare(b),
  );
  const objectiveId = order[done.length % order.length] as string;
  const all = questionsFor(pack, [objectiveId]);
  const unseen = all.filter((i) => !done.some((a) => a.itemId === i.id));
  const history = evidence
    .filter((e) => e.mode === 'practise' && pack.items.get(e.itemId)?.objectiveId === objectiveId)
    .map((e) => ({
      itemId: e.itemId,
      correct: e.correct,
      at: new Date(e.answeredAt).getTime(),
    }));
  return selectNextItem(
    unseen.length > 0 ? unseen : all,
    history,
    views.get(objectiveId)?.persistentMisconceptions ?? [],
  );
}
