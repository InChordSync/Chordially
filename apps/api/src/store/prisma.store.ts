import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import type {
  EligibilityStatus,
  ExperienceMode,
  MasteryState,
  TrustLevel,
} from '@chordially/contracts';
import type {
  IngestOutcome,
  NewRecord,
  Store,
  StoredEvidence,
  TransitionRow,
  VerificationRow,
} from './store';

const toVerification = (v: {
  rulesVersion: string;
  verifiedAt: Date;
  trustLevel: string;
  status: string;
  reasons: string[];
  lowerBound: Date;
  upperBound: Date;
}): VerificationRow => ({
  rulesVersion: v.rulesVersion,
  verifiedAt: v.verifiedAt,
  trustLevel: v.trustLevel as TrustLevel,
  status: v.status as EligibilityStatus,
  reasons: v.reasons,
  lowerBound: v.lowerBound,
  upperBound: v.upperBound,
});

@Injectable()
export class PrismaStore implements Store, OnModuleDestroy {
  private readonly db: PrismaClient;

  constructor(url: string) {
    this.db = new PrismaClient({ datasources: { db: { url } } });
  }

  async onModuleDestroy() {
    await this.db.$disconnect();
  }
  async recordExposure(profileId: string, experimentKey: string, variant: string, at: Date) {
    const r = await this.db.experimentExposure.createMany({
      data: [{ profileId, experimentKey, variant, at }],
      skipDuplicates: true,
    });
    return r.count === 1;
  }
  async listExposures(profileId: string) {
    const rows = await this.db.experimentExposure.findMany({
      where: { profileId },
      orderBy: { id: 'asc' },
    });
    return rows.map(({ experimentKey, variant, at }) => ({ experimentKey, variant, at }));
  }
  async ping() {
    await this.db.$queryRaw`SELECT 1`;
  }

  async createProfile(profileId: string, deviceId: string) {
    await this.db.profile.create({
      data: { id: profileId, devices: { create: { id: deviceId } } },
    });
  }
  async profileExists(profileId: string) {
    return (await this.db.profile.count({ where: { id: profileId } })) > 0;
  }
  async addDevice(profileId: string, deviceId: string) {
    const existing = await this.db.device.findUnique({
      where: { id: deviceId },
      select: { profileId: true },
    });
    if (existing) return existing.profileId === profileId;
    try {
      await this.db.device.create({ data: { id: deviceId, profileId } });
      return true;
    } catch {
      // Lost a race with a concurrent registration of the same id: re-read to see who owns it.
      return (
        (await this.db.device.findUnique({ where: { id: deviceId }, select: { profileId: true } }))
          ?.profileId === profileId
      );
    }
  }
  async deviceRegisteredAt(profileId: string, deviceId: string) {
    return (
      await this.db.device.findFirst({
        where: { id: deviceId, profileId },
        select: { createdAt: true },
      })
    )?.createdAt;
  }
  async countEvidenceSince(profileId: string, since: Date) {
    return this.db.evidence.count({ where: { profileId, receivedAt: { gte: since } } });
  }

  async ingest(
    profileId: string,
    batchId: string,
    records: NewRecord[],
    receivedAt: Date,
  ): Promise<IngestOutcome> {
    // Two uploads of the same record can both find nothing and both insert; the loser's transaction fails on the
    // primary key. Run it again: it now finds the winner's row and reports a duplicate (or a conflict), as it would
    // have had it arrived a moment later.
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await this.ingestOnce(profileId, batchId, records, receivedAt);
      } catch (e) {
        const raced = e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';
        if (!raced || attempt >= 3) throw e;
      }
    }
  }

  private ingestOnce(
    profileId: string,
    batchId: string,
    records: NewRecord[],
    receivedAt: Date,
  ): Promise<IngestOutcome> {
    return this.db.$transaction(async (tx) => {
      const existing = await tx.evidence.findMany({
        where: { evidenceId: { in: records.map((r) => r.evidence.evidenceId) } },
        select: { evidenceId: true, profileId: true, payloadHash: true },
      });
      const known = new Map(existing.map((e) => [e.evidenceId, e]));
      const outcome: IngestOutcome = { batchId, inserted: [], duplicates: [], conflicts: [] };
      const fresh: NewRecord[] = [];
      for (const r of records) {
        const prior = known.get(r.evidence.evidenceId);
        if (!prior) fresh.push(r);
        else
          (prior.profileId === profileId && prior.payloadHash === r.evidence.payloadHash
            ? outcome.duplicates
            : outcome.conflicts
          ).push(r.evidence.evidenceId);
      }
      if (fresh.length === 0) return outcome;
      await tx.ingestBatch.create({
        data: { id: batchId, profileId, receivedAt, recordCount: fresh.length },
      });
      // createMany inserts in array order, so ingestSeq follows the order the server accepted them.
      await tx.evidence.createMany({
        data: fresh.map(({ evidence: e }) => ({ ...e, profileId, batchId, receivedAt })),
      });
      await tx.evidenceVerification.createMany({
        data: fresh.map(({ evidence, verification: v }) => ({
          evidenceId: evidence.evidenceId,
          ...v,
        })),
      });
      outcome.inserted = fresh.map((r) => r.evidence.evidenceId);
      return outcome;
    });
  }

  async appendVerification(evidenceId: string, row: VerificationRow) {
    await this.db.evidenceVerification.create({ data: { evidenceId, ...row } });
  }

  async listEvidence(profileId: string): Promise<StoredEvidence[]> {
    const rows = await this.db.evidence.findMany({
      where: { profileId },
      orderBy: { ingestSeq: 'asc' },
      include: {
        batch: { select: { seq: true } },
        verifications: { orderBy: { id: 'desc' }, take: 1 },
      },
    });
    return rows.map((r) => {
      const v = r.verifications[0];
      if (!v) throw new Error(`Evidence ${r.evidenceId} has no verification row`);
      return {
        evidenceId: r.evidenceId,
        payloadHash: r.payloadHash,
        deviceId: r.deviceId,
        deviceSeq: r.deviceSeq,
        itemId: r.itemId,
        packVersion: r.packVersion,
        releaseId: r.releaseId,
        mode: r.mode as ExperienceMode,
        response: r.response,
        presentedAt: r.presentedAt,
        claimedAt: r.claimedAt,
        activeMs: r.activeMs,
        deviceNow: r.deviceNow,
        assisted: r.assisted,
        guessed: r.guessed,
        clientMark: r.clientMark,
        correct: r.correct,
        misconceptionId: r.misconceptionId,
        profileId: r.profileId,
        batchId: r.batchId,
        batchSeq: r.batch.seq,
        ingestSeq: r.ingestSeq,
        receivedAt: r.receivedAt,
        verification: toVerification(v),
      };
    });
  }

  async lastStates(profileId: string) {
    const rows = await this.db.progressTransition.findMany({
      where: { profileId },
      orderBy: { id: 'asc' },
    });
    const out = new Map<string, MasteryState>();
    for (const r of rows) out.set(r.objectiveId, r.toState as MasteryState);
    return out;
  }
  async appendTransitions(profileId: string, rows: TransitionRow[]) {
    if (rows.length === 0) return;
    await this.db.progressTransition.createMany({
      data: rows.map((r) => ({ ...r, profileId })) as Prisma.ProgressTransitionCreateManyInput[],
    });
  }
  async listTransitions(profileId: string) {
    const rows = await this.db.progressTransition.findMany({
      where: { profileId },
      orderBy: { id: 'asc' },
    });
    return rows.map((r) => ({
      profileId: r.profileId,
      objectiveId: r.objectiveId,
      fromState: r.fromState as MasteryState,
      toState: r.toState as MasteryState,
      reasonCode: r.reasonCode,
      trigger: r.trigger,
      paramsVersion: r.paramsVersion,
      at: r.at,
    }));
  }
}
