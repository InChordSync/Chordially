import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import type { ExperienceMode, TrustLevel } from '@chordially/contracts';
import type { IngestOutcome, NewEvidence, Store, StoredEvidence } from './store';

@Injectable()
export class PrismaStore implements Store, OnModuleDestroy {
  private readonly db: PrismaClient;

  constructor(url: string) {
    this.db = new PrismaClient({ datasources: { db: { url } } });
  }

  async onModuleDestroy() {
    await this.db.$disconnect();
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

  async ingest(
    profileId: string,
    batchId: string,
    records: NewEvidence[],
    receivedAt: Date,
  ): Promise<IngestOutcome> {
    return this.db.$transaction(async (tx) => {
      const existing = await tx.evidence.findMany({
        where: { evidenceId: { in: records.map((r) => r.evidenceId) } },
        select: { evidenceId: true, profileId: true },
      });
      const known = new Map(existing.map((e) => [e.evidenceId, e.profileId]));
      const fresh = records.filter((r) => !known.has(r.evidenceId));
      const outcome: IngestOutcome = {
        batchId,
        inserted: [],
        duplicates: records
          .filter((r) => known.get(r.evidenceId) === profileId)
          .map((r) => r.evidenceId),
        conflicts: records
          .filter((r) => known.has(r.evidenceId) && known.get(r.evidenceId) !== profileId)
          .map((r) => r.evidenceId),
      };
      if (fresh.length === 0) return outcome;
      await tx.ingestBatch.create({
        data: { id: batchId, profileId, receivedAt, recordCount: fresh.length },
      });
      // createMany inserts in array order, so ingestSeq follows the order the server accepted them.
      await tx.evidence.createMany({
        data: fresh.map((r) => ({ ...r, profileId, batchId, receivedAt })),
        skipDuplicates: true,
      });
      outcome.inserted = fresh.map((r) => r.evidenceId);
      return outcome;
    });
  }

  async listEvidence(profileId: string): Promise<StoredEvidence[]> {
    const rows = await this.db.evidence.findMany({
      where: { profileId },
      orderBy: { ingestSeq: 'asc' },
      include: { batch: { select: { seq: true } } },
    });
    return rows.map((r) => ({
      evidenceId: r.evidenceId,
      deviceId: r.deviceId,
      deviceSeq: r.deviceSeq,
      itemId: r.itemId,
      packVersion: r.packVersion,
      mode: r.mode as ExperienceMode,
      response: r.response,
      correct: r.correct,
      misconceptionId: r.misconceptionId,
      trust: r.trust as TrustLevel,
      assisted: r.assisted,
      guessed: r.guessed,
      claimedAt: r.claimedAt,
      profileId: r.profileId,
      batchId: r.batchId,
      batchSeq: r.batch.seq,
      ingestSeq: r.ingestSeq,
      receivedAt: r.receivedAt,
    }));
  }
}
