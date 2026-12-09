import { Inject, Injectable } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { mark } from '@chordially/assessment-core';
import { EvidenceRecord } from '@chordially/contracts';
import type { IngestRequest, IngestResponse, IngestResult } from '@chordially/contracts';
import type { Clock } from '../common/clock';
import { CLOCK, CONFIG, STORE } from '../common/tokens';
import type { AppConfig } from '../config/config';
import { ContentRepository } from '../content/content.repository';
import { ProgressService } from '../progress/progress.service';
import type { NewRecord, Store } from '../store/store';
import { verifyEvidence } from './verification';
import type { VerificationSettings } from './verification';

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

/** Canonical JSON (sorted keys), so the same record always hashes the same. */
const canonical = (v: unknown): string =>
  Array.isArray(v)
    ? `[${v.map(canonical).join(',')}]`
    : v && typeof v === 'object'
      ? `{${Object.keys(v as object)
          .sort()
          .map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`)
          .join(',')}}`
      : JSON.stringify(v);
export const payloadHash = (record: EvidenceRecord) =>
  createHash('sha256').update(canonical(record)).digest('hex');

@Injectable()
export class EvidenceService {
  private readonly settings: VerificationSettings;

  constructor(
    @Inject(STORE) private readonly store: Store,
    @Inject(ContentRepository) private readonly content: ContentRepository,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(CONFIG) private readonly config: AppConfig,
    @Inject(ProgressService) private readonly progress: ProgressService,
  ) {
    this.settings = {
      receiptWindowMs: config.EVIDENCE_RECEIPT_WINDOW_MINUTES * 60_000,
      skewThresholdMs: config.EVIDENCE_SKEW_THRESHOLD_MINUTES * 60_000,
      activeFloorMs: config.EVIDENCE_ACTIVE_FLOOR_MS,
    };
  }

  /**
   * Ingestion (SAD §14.11.6). Every record gets its own outcome; one bad record never sinks the batch.
   * The server re-marks, verifies against server-observed facts, and appends. It never accepts a
   * server-owned field from the client (the record schema is strict).
   */
  async ingest(profileId: string, request: IngestRequest): Promise<IngestResponse> {
    const receivedAt = this.clock.now();
    const batchId = randomUUID();
    const results: (IngestResult | null)[] = request.records.map(() => null);
    const toStore: { index: number; record: NewRecord }[] = [];
    const seen = new Map<string, string>();
    const volumeAnomaly =
      (await this.store.countEvidenceSince(profileId, new Date(receivedAt.getTime() - HOUR_MS))) +
        request.records.length >
      this.config.EVIDENCE_ANOMALY_PER_HOUR;

    for (const [index, raw] of request.records.entries()) {
      const parsed = EvidenceRecord.safeParse(raw);
      if (!parsed.success) {
        const id = (raw as { evidenceId?: unknown } | null)?.evidenceId;
        results[index] = {
          evidenceId: typeof id === 'string' ? id : null,
          status: 'rejected_malformed',
          reasonCode: parsed.error.issues
            .slice(0, 3)
            .map((i) => `${i.path.join('.') || 'record'}: ${i.message}`)
            .join('; '),
        };
        continue;
      }
      const record = parsed.data;
      const hash = payloadHash(record);
      const earlier = seen.get(record.evidenceId);
      if (earlier !== undefined) {
        results[index] = {
          evidenceId: record.evidenceId,
          status: earlier === hash ? 'duplicate' : 'rejected_conflict',
          ...(earlier === hash ? {} : { reasonCode: 'same_id_different_payload' }),
        };
        continue;
      }
      seen.set(record.evidenceId, hash);

      const key = this.content.key(record.itemId);
      const release = this.content.release(record.itemId);
      if (!key || !release) {
        const claimed = new Date(record.answeredAt).getTime();
        results[index] = {
          evidenceId: record.evidenceId,
          status: 'unknown_item',
          reasonCode: 'unknown_item',
          retryable: receivedAt.getTime() - claimed < DAY_MS,
        };
        continue;
      }
      const deviceRegisteredAt = await this.store.deviceRegisteredAt(profileId, record.deviceId);
      if (!deviceRegisteredAt) {
        results[index] = {
          evidenceId: record.evidenceId,
          status: 'rejected_malformed',
          reasonCode: 'unknown_device',
        };
        continue;
      }
      const marked = mark(key, record.response);
      if (!marked.recognised) {
        results[index] = {
          evidenceId: record.evidenceId,
          status: 'rejected_malformed',
          reasonCode: 'invalid_response',
        };
        continue;
      }
      const verification = verifyEvidence(
        {
          record,
          receivedAt,
          itemPublishedAt: release.publishedAt,
          itemWithdrawn: release.withdrawn,
          deviceRegisteredAt,
          volumeAnomaly,
        },
        this.settings,
      );
      toStore.push({
        index,
        record: {
          evidence: {
            evidenceId: record.evidenceId,
            payloadHash: hash,
            deviceId: record.deviceId,
            deviceSeq: record.deviceSeq,
            itemId: record.itemId,
            packVersion: record.packVersion,
            mode: record.mode,
            response: record.response,
            presentedAt: new Date(record.presentedAt),
            claimedAt: new Date(record.answeredAt),
            activeMs: record.activeMs,
            deviceNow: record.deviceNow ? new Date(record.deviceNow) : null,
            assisted: record.assisted,
            guessed: record.guessed,
            clientMark: record.clientMark ?? null,
            correct: marked.correct,
            misconceptionId: marked.misconceptionId,
          },
          verification: {
            rulesVersion: verification.rulesVersion,
            verifiedAt: receivedAt,
            trustLevel: verification.trustLevel,
            status: verification.status,
            reasons: verification.reasons,
            lowerBound: verification.lowerBound,
            upperBound: verification.upperBound,
          },
        },
      });
    }

    let late = false;
    if (toStore.length > 0) {
      const outcome = await this.store.ingest(
        profileId,
        batchId,
        toStore.map((t) => t.record),
        receivedAt,
      );
      for (const { index, record } of toStore) {
        const id = record.evidence.evidenceId;
        const v = record.verification;
        if (outcome.conflicts.includes(id))
          results[index] = {
            evidenceId: id,
            status: 'rejected_conflict',
            reasonCode: 'id_conflict',
          };
        else if (outcome.duplicates.includes(id))
          results[index] = { evidenceId: id, status: 'duplicate' };
        else {
          results[index] = {
            evidenceId: id,
            status: 'accepted',
            trust: v.trustLevel,
            eligibility: v.status,
            reasons: v.reasons,
            serverCorrect: record.evidence.correct,
          };
          if (v.trustLevel === 'L') late = true;
        }
      }
      if (outcome.inserted.length > 0)
        await this.progress.recordTransitions(profileId, late ? 'late_evidence' : 'ingest');
    }
    return { batchId, receivedAt: receivedAt.toISOString(), results: results as IngestResult[] };
  }
}
