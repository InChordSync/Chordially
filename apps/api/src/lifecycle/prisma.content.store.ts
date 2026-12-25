import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import type { NewAudit } from '../platform/platform.store';
import type { VersionState } from './rules';
import { ReleaseConflict, createdReleases, unmetExpectation } from './content.store';
import type {
  BlindSolveRecord,
  ContentStore,
  Environment,
  EvidenceGuard,
  FindingPatch,
  FindingRecord,
  NoteRecord,
  ReviewOutcome,
  ReviewRecord,
  PointerRecord,
  ReleaseChange,
  ReleaseRecord,
  ValidationResult,
  VersionEvidence,
  VersionPatch,
  VersionRecord,
} from './content.store';

const auditData = (a: NewAudit): Prisma.AuditEventCreateManyInput => ({
  ...a,
  metadata: a.metadata as Prisma.InputJsonValue,
});

@Injectable()
export class PrismaContentStore implements ContentStore, OnModuleDestroy {
  private readonly db: PrismaClient;
  constructor(url: string) {
    this.db = new PrismaClient({ datasources: { db: { url } } });
  }
  async onModuleDestroy() {
    await this.db.$disconnect();
  }

  private toVersion(r: Prisma.ContentVersionGetPayload<object>): VersionRecord {
    return {
      ...r,
      state: r.state as VersionState,
      validation: r.validation as unknown as ValidationResult,
    };
  }
  private toPointer(r: Prisma.ContentPointerGetPayload<object>): PointerRecord {
    return { ...r, environment: r.environment as Environment };
  }

  async createVersion(rec: VersionRecord, audit: NewAudit) {
    await this.db.$transaction([
      this.db.contentVersion.create({
        data: {
          ...rec,
          source: rec.source as Prisma.InputJsonValue,
          validation: rec.validation as unknown as Prisma.InputJsonValue,
        },
      }),
      this.db.auditEvent.create({ data: auditData(audit) }),
    ]);
  }
  async getVersion(id: string) {
    const r = await this.db.contentVersion.findUnique({ where: { id } });
    return r ? this.toVersion(r) : undefined;
  }
  async listVersions(subjectId: string) {
    return (
      await this.db.contentVersion.findMany({ where: { subjectId }, orderBy: { createdAt: 'asc' } })
    ).map((r) => this.toVersion(r));
  }

  /**
   * Locks the version's row for the rest of the transaction and reads its evidence. Every guarded write of a version
   * (lifecycle transitions, review submission, finding changes) queues on this lock, so a guard always sees every
   * change that committed before it, and nothing it checked can change before its own write commits.
   */
  private async evidence(
    tx: Prisma.TransactionClient,
    versionId: string,
  ): Promise<VersionEvidence | undefined> {
    const locked = await tx.$queryRaw<
      { id: string }[]
    >`SELECT "id" FROM "ContentVersion" WHERE "id" = ${versionId}::uuid FOR UPDATE`;
    if (locked.length === 0) return undefined;
    const version = await tx.contentVersion.findUniqueOrThrow({ where: { id: versionId } });
    const reviews = await tx.contentReview.findMany({
      where: { versionId },
      orderBy: { startedAt: 'asc' },
    });
    const findings = await tx.contentFinding.findMany({
      where: { versionId },
      orderBy: { createdAt: 'asc' },
    });
    const solves = await tx.contentBlindSolve.findMany({
      where: { versionId },
      orderBy: { createdAt: 'asc' },
    });
    return {
      version: this.toVersion(version),
      reviews: reviews.map((r) => this.toReview(r)),
      findings: findings.map((f) => f as FindingRecord),
      solves,
    };
  }
  private async check(tx: Prisma.TransactionClient, versionId: string, guard?: EvidenceGuard) {
    if (!guard) return true;
    const e = await this.evidence(tx, versionId);
    if (!e) return false;
    guard(e);
    return true;
  }

  private async writeChange(tx: Prisma.TransactionClient, change: ReleaseChange) {
    // One lock per unit for the rest of the transaction: every change to a unit's releases and pointers queues here, so
    // the expectations below see every change that committed first, and nothing can move a pointer before this commits.
    const units = new Set(
      [...createdReleases(change), ...change.pointers, ...(change.expect ?? [])].map(
        (x) => `${x.subjectId}/${x.unitId}`,
      ),
    );
    for (const unit of [...units].sort())
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`release:${unit}`}))`;
    if (change.expect?.length || change.liveReleaseIds?.length) {
      const pointers = await tx.contentPointer.findMany({
        where: {
          OR: (change.expect ?? []).map((e) => ({
            subjectId: e.subjectId,
            unitId: e.unitId,
            environment: e.environment,
          })),
        },
      });
      const live = await tx.contentRelease.findMany({
        where: { id: { in: change.liveReleaseIds ?? [] } },
        select: { id: true, withdrawnAt: true },
      });
      const unmet = unmetExpectation(
        change,
        (e) =>
          pointers.find(
            (p) =>
              p.subjectId === e.subjectId &&
              p.unitId === e.unitId &&
              p.environment === e.environment,
          )?.releaseId ?? null,
        (id) => live.find((r) => r.id === id)?.withdrawnAt !== null,
      );
      if (unmet) throw unmet;
    }
    for (const r of createdReleases(change)) await tx.contentRelease.create({ data: r });
    if (change.withdrawReleaseIds?.ids.length)
      await tx.contentRelease.updateMany({
        where: { id: { in: change.withdrawReleaseIds.ids } },
        data: { withdrawnAt: change.withdrawReleaseIds.at },
      });
    for (const p of change.pointers)
      await tx.contentPointer.upsert({
        where: {
          subjectId_unitId_environment: {
            subjectId: p.subjectId,
            unitId: p.unitId,
            environment: p.environment,
          },
        },
        create: p,
        update: p,
      });
    if (change.audits.length)
      await tx.auditEvent.createMany({ data: change.audits.map(auditData) });
  }
  private async guarded<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')
        throw new ReleaseConflict('release sequence already taken');
      throw e;
    }
  }

  async transition(
    id: string,
    from: VersionState,
    to: VersionState,
    patch: VersionPatch,
    change: Omit<ReleaseChange, 'pointers'> & { pointers?: PointerRecord[] },
    guard?: EvidenceGuard,
  ) {
    return this.guarded(() =>
      this.db.$transaction(async (tx) => {
        if (!(await this.check(tx, id, guard))) return false;
        const r = await tx.contentVersion.updateMany({
          where: { id, state: from },
          data: { ...patch, state: to },
        });
        if (r.count !== 1) return false;
        await this.writeChange(tx, { ...change, pointers: change.pointers ?? [] });
        return true;
      }),
    );
  }

  async addBlindSolve(rec: BlindSolveRecord, audit: NewAudit, maxAttempts?: number) {
    return this.db.$transaction(async (tx) => {
      if (maxAttempts !== undefined) {
        // One lock per (version, solver) for the rest of this transaction: concurrent attempts queue here, so the
        // count below always includes every attempt that committed before this one.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`solve:${rec.versionId}:${rec.solverId}`}))`;
        const used = await tx.contentBlindSolve.count({
          where: { versionId: rec.versionId, solverId: rec.solverId },
        });
        if (used >= maxAttempts) return false;
      }
      await tx.contentBlindSolve.create({ data: rec });
      await tx.auditEvent.create({ data: auditData(audit) });
      return true;
    });
  }
  async listBlindSolves(versionId: string) {
    return this.db.contentBlindSolve.findMany({
      where: { versionId },
      orderBy: { createdAt: 'asc' },
    });
  }
  async addNote(rec: NoteRecord, audit: NewAudit) {
    await this.db.$transaction([
      this.db.contentNote.create({ data: rec }),
      this.db.auditEvent.create({ data: auditData(audit) }),
    ]);
  }
  async listNotes(versionId: string) {
    return (
      await this.db.contentNote.findMany({ where: { versionId }, orderBy: { createdAt: 'asc' } })
    ).map((n) => ({ ...n, source: n.source as 'human' | 'ai' }));
  }

  private toReview(r: Prisma.ContentReviewGetPayload<object>): ReviewRecord {
    return {
      ...r,
      status: r.status as ReviewRecord['status'],
      outcome: r.outcome as ReviewOutcome | null,
    };
  }
  async startReview(rec: ReviewRecord, audit: NewAudit) {
    try {
      await this.db.$transaction([
        this.db.contentReview.create({ data: rec }),
        this.db.auditEvent.create({ data: auditData(audit) }),
      ]);
      return { review: rec, created: true };
    } catch (e) {
      // The (version, reviewer) unique key: a concurrent or repeated start returns the review that exists.
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        const r = await this.db.contentReview.findUniqueOrThrow({
          where: { versionId_reviewerId: { versionId: rec.versionId, reviewerId: rec.reviewerId } },
        });
        return { review: this.toReview(r), created: false };
      }
      throw e;
    }
  }
  async listReviews(versionId: string) {
    return (
      await this.db.contentReview.findMany({ where: { versionId }, orderBy: { startedAt: 'asc' } })
    ).map((r) => this.toReview(r));
  }
  async submitReview(
    id: string,
    outcome: ReviewOutcome,
    at: Date,
    audit: NewAudit,
    guard?: EvidenceGuard,
  ) {
    return this.db.$transaction(async (tx) => {
      const r = await tx.contentReview.findUnique({ where: { id } });
      if (!r || !(await this.check(tx, r.versionId, guard))) return false;
      const n = await tx.contentReview.updateMany({
        where: { id, status: 'in_progress' },
        data: { status: 'submitted', outcome, submittedAt: at },
      });
      if (n.count === 0) return false;
      await tx.auditEvent.create({ data: auditData(audit) });
      return true;
    });
  }
  async addFinding(rec: FindingRecord, audit: NewAudit, guard?: EvidenceGuard) {
    await this.db.$transaction(async (tx) => {
      if (!(await this.check(tx, rec.versionId, guard))) throw new Error('version not found');
      await tx.contentFinding.create({ data: rec });
      await tx.auditEvent.create({ data: auditData(audit) });
    });
  }
  async updateFinding(
    id: string,
    patch: FindingPatch,
    at: Date,
    audit: NewAudit,
    guard?: EvidenceGuard,
  ) {
    return this.db.$transaction(async (tx) => {
      const f = await tx.contentFinding.findUnique({ where: { id } });
      if (!f || !(await this.check(tx, f.versionId, guard))) return false;
      const open = await tx.contentReview.count({
        where: { versionId: f.versionId, reviewerId: f.reviewerId, status: 'in_progress' },
      });
      if (open === 0) return false;
      await tx.contentFinding.update({ where: { id }, data: { ...patch, updatedAt: at } });
      await tx.auditEvent.create({ data: auditData(audit) });
      return true;
    });
  }
  async listFindings(versionId: string) {
    return (
      await this.db.contentFinding.findMany({ where: { versionId }, orderBy: { createdAt: 'asc' } })
    ).map((f) => f as FindingRecord);
  }

  async getRelease(id: string) {
    return (await this.db.contentRelease.findUnique({ where: { id } })) ?? undefined;
  }
  async listReleases(subjectId: string): Promise<ReleaseRecord[]> {
    return this.db.contentRelease.findMany({
      where: { subjectId },
      orderBy: [{ sequence: 'asc' }, { createdAt: 'asc' }],
    });
  }
  async getPointer(subjectId: string, unitId: string, environment: Environment) {
    const r = await this.db.contentPointer.findUnique({
      where: { subjectId_unitId_environment: { subjectId, unitId, environment } },
    });
    return r ? this.toPointer(r) : undefined;
  }
  async listAllPointers() {
    return (await this.db.contentPointer.findMany()).map((r) => this.toPointer(r));
  }
  async listPointers(subjectId: string) {
    return (await this.db.contentPointer.findMany({ where: { subjectId } })).map((r) =>
      this.toPointer(r),
    );
  }
  async applyReleaseChange(change: ReleaseChange) {
    await this.guarded(() => this.db.$transaction((tx) => this.writeChange(tx, change)));
  }
}
