import { Inject, Injectable } from '@nestjs/common';
import { countByState, DEFAULT_PARAMS, evaluateObjective } from '@chordially/mastery-engine';
import type { EngineAttempt } from '@chordially/mastery-engine';
import type { ObjectiveProgress, ProgressResponse } from '@chordially/contracts';
import type { Clock } from '../common/clock';
import { CLOCK, STORE } from '../common/tokens';
import { ContentRepository } from '../content/content.repository';
import type { ActiveContent } from '../content/content.repository';
import { RESTRICTIVE_ONLY } from '../evidence/verification';
import type { Store, StoredEvidence } from '../store/store';

/** Evidence the mastery engine may see: eligible, or ineligible only because of assistance or a guess. */
export function engineInput(
  evidence: StoredEvidence[],
  content: ActiveContent,
): Map<string, EngineAttempt[]> {
  const byObjective = new Map<string, EngineAttempt[]>();
  for (const e of evidence) {
    const v = e.verification;
    const usable =
      v.status === 'eligible' ||
      (v.status === 'excluded' && v.reasons.every((r) => RESTRICTIVE_ONLY.has(r)));
    const item = content.item(e.itemId);
    if (!usable || !item) continue;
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
  return byObjective;
}

@Injectable()
export class ProgressService {
  constructor(
    @Inject(STORE) private readonly store: Store,
    @Inject(ContentRepository) private readonly content: ContentRepository,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /**
   * The live content of every unit this learner has worked in: the deployment's own unit, and the unit of each release
   * their evidence names. Progress is shown for all of them, so work in one unit never hides another.
   */
  private async liveContents(evidence: StoredEvidence[]): Promise<ActiveContent[]> {
    const out = new Map<string, ActiveContent>();
    const add = (c: ActiveContent | null) => {
      if (c) out.set(`${c.subjectId}/${c.unitId}`, c);
    };
    add(await this.content.active());
    const releaseIds = [...new Set(evidence.flatMap((e) => (e.releaseId ? [e.releaseId] : [])))];
    for (const id of releaseIds) {
      const named = await this.content.byRelease(id);
      if ('unavailable' in named || out.has(`${named.subjectId}/${named.unitId}`)) continue;
      add(await this.content.active({ subjectId: named.subjectId, unitId: named.unitId }));
    }
    return [...out.values()];
  }

  private async project(profileId: string, now: Date): Promise<ObjectiveProgress[]> {
    const evidence = await this.store.listEvidence(profileId);
    const contents = await this.liveContents(evidence);
    return contents.flatMap((active) => {
      const byObjective = engineInput(evidence, active);
      return active.unit.objectives.map((o) => {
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
    });
  }

  /** Progress is always derived by replaying the evidence log; nothing here is stored or editable. */
  async forProfile(profileId: string): Promise<ProgressResponse> {
    const now = this.clock.now();
    const objectives = await this.project(profileId, now);
    return {
      asOf: now.toISOString(),
      paramsVersion: DEFAULT_PARAMS.version,
      objectives,
      counts: countByState(objectives),
    };
  }

  /** Appends a transition row for every objective whose state changed (O-5: trigger=late_evidence for late records; trigger=merge after a guest merge). */
  async recordTransitions(profileId: string, trigger: 'ingest' | 'late_evidence' | 'merge') {
    const now = this.clock.now();
    const objectives = await this.project(profileId, now);
    const last = await this.store.lastStates(profileId);
    const rows = objectives.flatMap((o) => {
      const from = last.get(o.objectiveId) ?? 'not_started';
      return from === o.state
        ? []
        : [
            {
              objectiveId: o.objectiveId,
              fromState: from,
              toState: o.state,
              reasonCode: o.reasonCode,
              trigger,
              paramsVersion: DEFAULT_PARAMS.version,
              at: now,
            },
          ];
    });
    await this.store.appendTransitions(profileId, rows);
  }

  transitions(profileId: string) {
    return this.store.listTransitions(profileId);
  }
}
