import { mark } from '@chordially/assessment-core';
import type { ItemKey, PackItem } from '@chordially/contracts';
import type { LoadedPack } from './pack';
import { seededOrder } from './learner';
import type { ExamSession } from './learner';

export interface ExamItemResult {
  itemId: string;
  objectiveId: string;
  response: string | null;
  answered: boolean;
  correct: boolean;
  misconceptionId: string | null;
}
export interface ExamResult {
  items: ExamItemResult[];
  correct: number;
  total: number;
  byObjective: { objectiveId: string; correct: number; total: number }[];
}

/** Marks a finished sitting. Unanswered and unrecognised responses count as not correct. */
export function scoreExam(
  items: PackItem[],
  keys: Map<string, ItemKey>,
  answers: Record<string, string>,
): ExamResult {
  const results = items.map((item): ExamItemResult => {
    const response = answers[item.id]?.trim() ? (answers[item.id] as string) : null;
    const key = keys.get(item.id);
    if (response === null || !key)
      return {
        itemId: item.id,
        objectiveId: item.objectiveId,
        response,
        answered: false,
        correct: false,
        misconceptionId: null,
      };
    const m = mark(key, response);
    return {
      itemId: item.id,
      objectiveId: item.objectiveId,
      response,
      answered: m.recognised,
      correct: m.correct,
      misconceptionId: m.misconceptionId,
    };
  });
  const objectives = [...new Set(results.map((r) => r.objectiveId))];
  return {
    items: results,
    correct: results.filter((r) => r.correct).length,
    total: results.length,
    byObjective: objectives.map((o) => ({
      objectiveId: o,
      correct: results.filter((r) => r.objectiveId === o && r.correct).length,
      total: results.filter((r) => r.objectiveId === o).length,
    })),
  };
}

export const formatClock = (seconds: number) =>
  `${Math.floor(Math.max(0, seconds) / 60)}:${String(Math.max(0, seconds) % 60).padStart(2, '0')}`;

// ---------------------------------------------------------------- sittings

/** Minutes allowed per question in a custom paper: the same rate as the pack's own mock paper. */
export const MINUTES_PER_QUESTION = 2.5;
export const CUSTOM_SIZES = [5, 10, 15] as const;

/**
 * A custom paper: main-bank questions from the chosen objectives, balanced across them and in an order fixed by the
 * seed (the session id), so the same paper comes back after a refresh. It is practice, not an official paper.
 */
export function buildCustomPaper(
  pack: LoadedPack,
  objectiveIds: string[],
  count: number,
  seed: string,
): string[] {
  const queues = objectiveIds.map((o) =>
    seededOrder(
      [...pack.items.values()].filter((i) => i.bank === 'main' && i.objectiveId === o),
      `${seed}:${o}`,
    ),
  );
  const picked: string[] = [];
  for (let round = 0; picked.length < count; round += 1) {
    let any = false;
    for (const q of queues) {
      const item = q[round];
      if (item && picked.length < count) {
        picked.push(item.id);
        any = true;
      }
    }
    if (!any) break;
  }
  return seededOrder(picked, `${seed}:order`);
}

export const remainingMs = (e: ExamSession, now = Date.now()) =>
  Math.max(0, e.startedAt + e.durationMs - now);

export const hasAnswer = (e: ExamSession, itemId: string) => !!e.answers[itemId]?.trim();

export interface Tally {
  answered: number;
  unanswered: number;
  flagged: number;
}
export function tally(e: ExamSession): Tally {
  const answered = e.itemIds.filter((id) => hasAnswer(e, id)).length;
  return {
    answered,
    unanswered: e.itemIds.length - answered,
    flagged: e.flags.filter((f) => e.itemIds.includes(f)).length,
  };
}
