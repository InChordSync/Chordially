import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import type { Prisma } from '@prisma/client';
import type { Role } from '../access/permissions';
import type {
  ActorType,
  AssignmentRecord,
  AuditQuery,
  AuditRecord,
  FlagRecord,
  NewAudit,
  PlatformStore,
  SessionRecord,
  StaffRecord,
} from './platform.store';

@Injectable()
export class PrismaPlatformStore implements PlatformStore, OnModuleDestroy {
  private readonly db: Prisma.TransactionClient;
  private readonly root: PrismaClient | undefined;
  /** A database URL for the application's store, or an open transaction for a store scoped to it. */
  constructor(source: string | Prisma.TransactionClient) {
    if (typeof source === 'string') {
      this.root = new PrismaClient({ datasources: { db: { url: source } } });
      this.db = this.root;
    } else {
      this.root = undefined;
      this.db = source;
    }
  }
  async onModuleDestroy() {
    await this.root?.$disconnect();
  }

  async transact<T>(work: (tx: PlatformStore) => Promise<T>): Promise<T> {
    // Already inside a transaction: the work joins it.
    if (!this.root) return work(this);
    return this.root.$transaction((tx) => work(new PrismaPlatformStore(tx)));
  }

  async createStaff(rec: StaffRecord) {
    await this.db.staffUser.create({ data: rec });
  }
  async findStaffByEmail(email: string) {
    return (await this.db.staffUser.findUnique({ where: { email } })) ?? undefined;
  }
  async findStaff(id: string) {
    return (await this.db.staffUser.findUnique({ where: { id } })) ?? undefined;
  }
  async updateStaff(id: string, patch: Partial<Omit<StaffRecord, 'id' | 'email' | 'createdAt'>>) {
    await this.db.staffUser.update({ where: { id }, data: patch });
  }
  async listStaff() {
    return this.db.staffUser.findMany({ orderBy: { createdAt: 'asc' } });
  }

  async createSession(rec: SessionRecord) {
    await this.db.staffSession.create({ data: rec });
  }
  async findSessionByTokenHash(tokenHash: string) {
    return (await this.db.staffSession.findUnique({ where: { tokenHash } })) ?? undefined;
  }
  async updateSession(
    id: string,
    patch: Partial<Pick<SessionRecord, 'mfaVerified' | 'revokedAt'>>,
  ) {
    await this.db.staffSession.update({ where: { id }, data: patch });
  }
  async revokeSessionsFor(staffId: string, at: Date) {
    await this.db.staffSession.updateMany({
      where: { staffId, revokedAt: null },
      data: { revokedAt: at },
    });
  }

  async addAssignment(rec: AssignmentRecord) {
    await this.db.roleAssignment.create({ data: rec });
  }
  async revokeAssignment(id: string, at: Date) {
    const r = await this.db.roleAssignment.updateMany({
      where: { id, revokedAt: null },
      data: { revokedAt: at },
    });
    return r.count > 0;
  }
  async listAssignments(staffId?: string) {
    const rows = await this.db.roleAssignment.findMany({
      where: staffId ? { staffId } : {},
      orderBy: { createdAt: 'asc' },
    });
    return rows.map((r) => ({ ...r, role: r.role as Role }));
  }

  async appendAudit(rec: NewAudit) {
    const row = await this.db.auditEvent.create({
      data: { ...rec, metadata: rec.metadata as Prisma.InputJsonValue },
    });
    return row.id;
  }
  async searchAudit(q: AuditQuery): Promise<AuditRecord[]> {
    const rows = await this.db.auditEvent.findMany({
      where: {
        ...(q.actorId ? { actorId: q.actorId } : {}),
        ...(q.action ? { action: q.action } : {}),
        ...(q.targetType ? { targetType: q.targetType } : {}),
        ...(q.targetId ? { targetId: q.targetId } : {}),
        ...(q.subjectId ? { metadata: { path: ['subjectId'], equals: q.subjectId } } : {}),
        ...(q.from || q.to
          ? { at: { ...(q.from ? { gte: q.from } : {}), ...(q.to ? { lte: q.to } : {}) } }
          : {}),
        ...(q.beforeId ? { id: { lt: q.beforeId } } : {}),
      },
      orderBy: { id: 'desc' },
      take: q.limit,
    });
    return rows.map((r) => ({
      ...r,
      actorType: r.actorType as ActorType,
      metadata: r.metadata as Record<string, unknown>,
    }));
  }

  async upsertFlag(rec: FlagRecord) {
    await this.db.featureFlag.upsert({ where: { key: rec.key }, create: rec, update: rec });
  }
  async getFlag(key: string) {
    return (await this.db.featureFlag.findUnique({ where: { key } })) ?? undefined;
  }
  async listFlags() {
    return this.db.featureFlag.findMany({ orderBy: { key: 'asc' } });
  }
}
