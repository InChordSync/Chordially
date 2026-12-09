import { mark } from '@chordially/assessment-core';
import type { ItemKey, PackItem } from '@chordially/contracts';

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
