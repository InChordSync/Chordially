import { DIFFICULTY_RANK } from '@chordially/contracts';
import type { PackItem } from '@chordially/contracts';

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
