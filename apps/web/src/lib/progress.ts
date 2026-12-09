import { evaluateLocal } from '@chordially/mastery-engine';
import type { ObjectiveMastery } from '@chordially/mastery-engine';
import type { ItemKey } from '@chordially/contracts';
import type { LocalEvidence } from './db';
import type { LoadedPack } from './pack';

export type LocalProgress = Map<string, ObjectiveMastery>;

/**
 * Provisional, on-device progress from local evidence, in the learner's own order. It is shown until
 * the server's authoritative evaluation is available, and labelled as provisional in the UI.
 */
export function localProgress(
  pack: LoadedPack,
  evidence: LocalEvidence[],
  now = Date.now(),
): LocalProgress {
  const byObjective = new Map<string, LocalEvidence[]>();
  for (const e of evidence) {
    if (e.mode === 'learn') continue;
    const item = pack.items.get(e.itemId);
    if (!item) continue;
    byObjective.set(item.objectiveId, [...(byObjective.get(item.objectiveId) ?? []), e]);
  }
  const out: LocalProgress = new Map();
  for (const o of pack.unit.objectives) {
    const attempts = (byObjective.get(o.id) ?? []).map((e) => ({
      evidenceId: e.evidenceId,
      itemId: e.itemId,
      correct: e.correct,
      assisted: e.assisted,
      guessed: e.guessed,
      difficulty: pack.items.get(e.itemId)!.difficulty,
      misconceptionId: e.misconceptionId,
      targetsMisconceptions: pack.items.get(e.itemId)!.targetsMisconceptions,
      claimedAtMs: new Date(e.answeredAt).getTime(),
      deviceId: e.deviceId,
      deviceSeq: e.deviceSeq,
    }));
    out.set(
      o.id,
      evaluateLocal(attempts, { id: o.id, highestDifficulty: o.highestDifficulty }, now),
    );
  }
  return out;
}

export function keyFor(keys: Map<string, ItemKey> | null, itemId: string): ItemKey | undefined {
  return keys?.get(itemId);
}
