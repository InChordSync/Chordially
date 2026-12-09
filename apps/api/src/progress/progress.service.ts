import { Inject, Injectable } from '@nestjs/common';
import { countByState, DEFAULT_PARAMS, evaluateObjective } from '@chordially/mastery-engine';
import type { EngineAttempt } from '@chordially/mastery-engine';
import type { ProgressResponse } from '@chordially/contracts';
import type { Clock } from '../common/clock';
import { CLOCK, STORE } from '../common/tokens';
import { ContentRepository } from '../content/content.repository';
import type { Store } from '../store/store';

@Injectable()
export class ProgressService {
  constructor(
    @Inject(STORE) private readonly store: Store,
    @Inject(ContentRepository) private readonly content: ContentRepository,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /** Progress is always derived by replaying the evidence log; nothing here is stored or editable. */
  async forProfile(profileId: string): Promise<ProgressResponse> {
    const now = this.clock.now();
    const evidence = await this.store.listEvidence(profileId);
    const byObjective = new Map<string, EngineAttempt[]>();
    for (const e of evidence) {
      if (e.trust === 'L') continue;
      const item = this.content.item(e.itemId);
      if (!item) continue;
      const attempt: EngineAttempt = {
        evidenceId: e.evidenceId,
        itemId: e.itemId,
        correct: e.correct,
        assisted: e.assisted,
        guessed: e.guessed,
        difficulty: item.difficulty,
        misconceptionId: e.misconceptionId,
        targetsMisconceptions: item.targetsMisconceptions,
        receivedAtMs: e.receivedAt.getTime(),
        batchSeq: e.batchSeq,
        ingestSeq: e.ingestSeq,
        claimedAtMs: e.claimedAt.getTime(),
        deviceId: e.deviceId,
        deviceSeq: e.deviceSeq,
      };
      byObjective.set(item.objectiveId, [...(byObjective.get(item.objectiveId) ?? []), attempt]);
    }
    const objectives = this.content.unit.objectives.map((o) => {
      const m = evaluateObjective(
        byObjective.get(o.id) ?? [],
        { id: o.id, highestDifficulty: o.highestDifficulty },
        now.getTime(),
      );
      return {
        objectiveId: o.id,
        state: m.state,
        reason: m.reason,
        reasonCode: m.reasonCode,
        qualifyingAttempts: m.qualifyingAttempts,
        correctInWindow: m.correctInWindow,
        windowSize: m.windowSize,
        provisionalUpgrade: m.provisionalUpgrade,
        persistentMisconceptions: m.persistentMisconceptions,
      };
    });
    return {
      asOf: now.toISOString(),
      paramsVersion: DEFAULT_PARAMS.version,
      objectives,
      counts: countByState(objectives),
    };
  }
}
