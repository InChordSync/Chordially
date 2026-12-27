import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { mark } from '@chordially/assessment-core';
import { EvidenceRecord } from '@chordially/contracts';
import type { IngestRequest, IngestResponse, IngestResult } from '@chordially/contracts';
import { SubjectAccessService } from '../commerce/access.service';
import { canonical, sha256Hex } from '../common/canonical';
import type { Clock } from '../common/clock';
import { CLOCK, CONFIG, STORE } from '../common/tokens';
import type { AppConfig } from '../config/config';
import { ContentRepository } from '../content/content.repository';
import type { ActiveContent } from '../content/content.repository';
import { ProgressService } from '../progress/progress.service';
import type { NewRecord, Store, StoredEvidence } from '../store/store';
import { verifyEvidence } from './verification';
import type { VerificationSettings } from './verification';

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

type EarlierRelease = Awaited<ReturnType<ContentRepository['byRelease']>>;

/**
 * Why a release named by a record cannot mark it, or null when it can. Only releases that are not withdrawn and are
 * not newer than the live release of their own unit qualify, so a client cannot reach staged or unpublished content.
 */
function releaseRefusal(
  found: EarlierRelease,
  active: ActiveContent | null,
  recent: boolean,
): { reasonCode: string; retryable: boolean } | null {
  if ('unavailable' in found) {
    const code = found.unavailable;
    if (code === 'release_withdrawn') return { reasonCode: 'release_withdrawn', retryable: false };
    if (code === 'release_missing' || code === 'release_mismatch')
      return { reasonCode: 'unknown_release', retryable: false };
    return { reasonCode: 'release_unavailable', retryable: recent };
  }
  // Newer than the live release (or the unit has none live here): the server may simply be behind, or have rolled
  // back; wait rather than guess.
  if (!active || found.sequence > active.sequence)
    return { reasonCode: 'release_not_live', retryable: recent };
  return null;
}

/**
 * Whether a record is the same answer the server already holds. Device identity (`deviceId`, `deviceSeq`) is the one
 * thing allowed to differ: a device replacement re-sends the same answer under its new identity. Everything that
 * decides marking or trust must match, compared as instants and values rather than as text.
 */
export function sameAnswer(record: EvidenceRecord, held: StoredEvidence): boolean {
  const at = (iso: string) => new Date(iso).getTime();
  return (
    record.itemId === held.itemId &&
    record.packVersion === held.packVersion &&
    (record.releaseId ?? null) === held.releaseId &&
    record.mode === held.mode &&
    record.response === held.response &&
    at(record.presentedAt) === held.presentedAt.getTime() &&
    at(record.answeredAt) === held.claimedAt.getTime() &&
    record.activeMs === held.activeMs &&
    (record.deviceNow ? at(record.deviceNow) : null) === (held.deviceNow?.getTime() ?? null) &&
    record.assisted === held.assisted &&
    record.guessed === held.guessed &&
    (record.clientMark ?? null) === held.clientMark
  );
}

export const payloadHash = (record: EvidenceRecord) => sha256Hex(canonical(record));

@Injectable()
export class EvidenceService {
  private readonly settings: VerificationSettings;

  constructor(
    @Inject(STORE) private readonly store: Store,
    @Inject(ContentRepository) private readonly content: ContentRepository,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(CONFIG) private readonly config: AppConfig,
    @Inject(ProgressService) private readonly progress: ProgressService,
    @Inject(SubjectAccessService) private readonly access: SubjectAccessService,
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
   *
   * Release association (documented limits): a record that names a release (`releaseId`) is marked against exactly that
   * release's answer key, never the live one, provided it is a non-withdrawn release of this unit no newer than the
   * live one. Otherwise the result is `release_mismatch` with a reason code and `retryable`. An item whose version or
   * key differs in the live release is stored and marked as answered, but excluded from mastery (`superseded_item`).
   * Records without `releaseId` (clients that predate it) are marked against the live release. A release is not tied
   * to the environment it was promoted to, so a staging-only release older than the live one can still be named.
   */
  async ingest(
    profileId: string,
    request: IngestRequest,
    accountId?: string,
  ): Promise<IngestResponse> {
    const receivedAt = this.clock.now();
    // One release per unit is used for the whole batch, so every record of a unit is marked against the same content.
    // `active` is the deployment's own unit, for records that name no release.
    const active = await this.content.active();
    const liveByUnit = new Map<string, ActiveContent | null>();
    const liveOf = async (c: ActiveContent): Promise<ActiveContent | null> => {
      const key = `${c.subjectId}/${c.unitId}`;
      if (!liveByUnit.has(key))
        liveByUnit.set(
          key,
          active && active.subjectId === c.subjectId && active.unitId === c.unitId
            ? active
            : await this.content.active({ subjectId: c.subjectId, unitId: c.unitId }),
        );
      return liveByUnit.get(key) ?? null;
    };
    const batchId = randomUUID();
    const results: (IngestResult | null)[] = request.records.map(() => null);
    const toStore: { index: number; record: NewRecord }[] = [];
    const seen = new Map<string, string>();
    // Releases other than the live one that records in this batch name, looked up once each.
    const otherReleases = new Map<string, Awaited<ReturnType<ContentRepository['byRelease']>>>();
    const volumeAnomaly =
      (await this.store.countEvidenceSince(profileId, new Date(receivedAt.getTime() - HOUR_MS))) +
        request.records.length >
      this.config.EVIDENCE_ANOMALY_PER_HOUR;
    // What this learner already holds, so a repeat sent by a device that has since been unlinked still settles.
    const held = await this.store.heldEvidence(
      profileId,
      request.records
        .map((r) => (r as { evidenceId?: unknown } | null)?.evidenceId)
        .filter((id): id is string => typeof id === 'string'),
    );

    const allowed = new Map<string, boolean>();
    const mayUse = async (subjectId: string) => {
      let ok = allowed.get(subjectId);
      if (ok === undefined)
        allowed.set(subjectId, (ok = await this.access.canAccess(subjectId, accountId)));
      return ok;
    };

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

      // Already held by this learner (or a guest profile merged into it), under any of their devices: the server's own
      // record answers. A repeat, including one re-sent under a replacement device after a lost reply, settles with the
      // verdict the server gave the first time. Nothing is written, so history is never touched, and only evidence in
      // the caller's own family is ever consulted, so another learner's record is never revealed.
      const prior = held.get(record.evidenceId);
      if (prior && sameAnswer(record, prior)) {
        results[index] = {
          evidenceId: record.evidenceId,
          status: 'duplicate',
          trust: prior.verification.trustLevel,
          eligibility: prior.verification.status,
          reasons: prior.verification.reasons,
          serverCorrect: prior.correct,
        };
        continue;
      }

      const claimed = new Date(record.answeredAt).getTime();
      const recent = receivedAt.getTime() - claimed < DAY_MS;
      // A record is marked against the release it names, never against another one. Without a live release there is
      // nothing to compare with, and the record waits.
      let content: ActiveContent | null = active;
      // The live release of the unit the record belongs to: the deployment's own unit, or the unit of the release named.
      let live: ActiveContent | null = active;
      if (record.releaseId && !(active && record.releaseId === active.releaseId)) {
        let found = otherReleases.get(record.releaseId);
        if (!found) {
          found = await this.content.byRelease(record.releaseId);
          otherReleases.set(record.releaseId, found);
        }
        live = 'unavailable' in found ? active : await liveOf(found);
        const refusal = releaseRefusal(found, live, recent);
        if (refusal) {
          results[index] = {
            evidenceId: record.evidenceId,
            status: 'release_mismatch',
            ...refusal,
          };
          continue;
        }
        content = found as ActiveContent;
      }
      if (content && record.releaseId && content.manifest.packVersion !== record.packVersion) {
        results[index] = {
          evidenceId: record.evidenceId,
          status: 'release_mismatch',
          reasonCode: 'pack_version_mismatch',
          retryable: false,
        };
        continue;
      }
      // Marking says whether an answer is right, so it needs the same access as reading the answer key. The device
      // keeps the record aside and sends it again once its account owns the subject.
      if (content && !(await mayUse(content.subjectId))) {
        results[index] = {
          evidenceId: record.evidenceId,
          status: 'release_mismatch',
          reasonCode: 'subject_locked',
          retryable: false,
        };
        continue;
      }
      const key = content?.key(record.itemId);
      const release = content?.release(record.itemId);
      if (!content || !key || !release) {
        // An item that is not in a release the learner named is a different item version, not a late arrival.
        results[index] =
          content && content.releaseId !== live?.releaseId
            ? {
                evidenceId: record.evidenceId,
                status: 'release_mismatch',
                reasonCode: 'item_not_in_release',
                retryable: false,
              }
            : {
                evidenceId: record.evidenceId,
                status: 'unknown_item',
                reasonCode: 'unknown_item',
                retryable: recent,
              };
        continue;
      }
      // The answered item version differs from the live one when the item or its answer key is not identical there.
      const version = (c: ActiveContent | null) =>
        canonical([c?.item(record.itemId), c?.key(record.itemId)]);
      const supersededItem =
        content.releaseId !== live?.releaseId && version(content) !== version(live);
      // Ownership is decided here and nowhere else: the device named in a record must be one of this learner's own, and
      // must not have been unlinked. A device id the client merely knows proves nothing.
      const standing = await this.store.deviceStanding(profileId, record.deviceId);
      if (!standing || standing.revokedAt) {
        results[index] = {
          evidenceId: record.evidenceId,
          status: 'rejected_malformed',
          reasonCode: standing ? 'device_revoked' : 'unknown_device',
        };
        continue;
      }
      const deviceRegisteredAt = standing.registeredAt;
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
          supersededItem,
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
            releaseId: record.releaseId ?? null,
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
