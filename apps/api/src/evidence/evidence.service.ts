import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { mark } from '@chordially/assessment-core';
import type {
  IngestRequest,
  IngestResponse,
  IngestResult,
  TrustLevel,
} from '@chordially/contracts';
import type { Clock } from '../common/clock';
import { CLOCK, STORE } from '../common/tokens';
import { ContentRepository } from '../content/content.repository';
import type { NewEvidence, Store } from '../store/store';

/**
 * Trust levels: P counts toward mastery; L is a Learn-mode check (shown to the learner, not counted);
 * X is excluded from mastery because the learner used help or guessed. Marking is always re-done here.
 */
export function trustFor(
  mode: IngestRequest['records'][number]['mode'],
  assisted: boolean,
  guessed: boolean,
): TrustLevel {
  if (assisted || guessed) return 'X';
  return mode === 'learn' ? 'L' : 'P';
}

@Injectable()
export class EvidenceService {
  constructor(
    @Inject(STORE) private readonly store: Store,
    @Inject(ContentRepository) private readonly content: ContentRepository,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async ingest(profileId: string, request: IngestRequest): Promise<IngestResponse> {
    const receivedAt = this.clock.now();
    const results = new Map<string, IngestResult>();
    const accepted: NewEvidence[] = [];
    const seen = new Set<string>();

    for (const r of request.records) {
      if (seen.has(r.evidenceId)) {
        results.set(r.evidenceId, { evidenceId: r.evidenceId, status: 'duplicate' });
        continue;
      }
      seen.add(r.evidenceId);
      const key = this.content.key(r.itemId);
      if (!key) {
        results.set(r.evidenceId, {
          evidenceId: r.evidenceId,
          status: 'rejected',
          reasonCode: 'unknown_item',
        });
        continue;
      }
      const marked = mark(key, r.response);
      if (!marked.recognised) {
        results.set(r.evidenceId, {
          evidenceId: r.evidenceId,
          status: 'rejected',
          reasonCode: 'unrecognised_response',
        });
        continue;
      }
      accepted.push({
        evidenceId: r.evidenceId,
        deviceId: r.deviceId,
        deviceSeq: r.deviceSeq,
        itemId: r.itemId,
        packVersion: r.packVersion,
        mode: r.mode,
        response: r.response,
        correct: marked.correct,
        misconceptionId: marked.misconceptionId,
        trust: trustFor(r.mode, r.assisted, r.guessed),
        assisted: r.assisted,
        guessed: r.guessed,
        claimedAt: new Date(r.answeredAt),
      });
    }

    const batchId = randomUUID();
    if (accepted.length > 0) {
      const outcome = await this.store.ingest(profileId, batchId, accepted, receivedAt);
      for (const e of accepted) {
        const status = outcome.conflicts.includes(e.evidenceId)
          ? 'rejected'
          : outcome.duplicates.includes(e.evidenceId)
            ? 'duplicate'
            : 'accepted';
        results.set(e.evidenceId, {
          evidenceId: e.evidenceId,
          status,
          ...(status === 'accepted' ? { trust: e.trust, serverCorrect: e.correct } : {}),
          ...(status === 'rejected' ? { reasonCode: 'id_conflict' } : {}),
        });
      }
    }
    return {
      batchId,
      receivedAt: receivedAt.toISOString(),
      results: request.records.map((r) => results.get(r.evidenceId) as IngestResult),
    };
  }
}
