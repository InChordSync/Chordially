import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import type { Prisma } from '@prisma/client';
import type { VersionState } from './rules';
import type {
  BlindSolveRecord,
  ContentStore,
  NoteRecord,
  PointerRecord,
  ReleaseRecord,
  ValidationResult,
  VersionPatch,
  VersionRecord,
} from './content.store';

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

  async createVersion(rec: VersionRecord) {
    await this.db.contentVersion.create({
      data: {
        ...rec,
        source: rec.source as Prisma.InputJsonValue,
        validation: rec.validation as unknown as Prisma.InputJsonValue,
      },
    });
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
  async transition(id: string, from: VersionState, to: VersionState, patch: VersionPatch) {
    const r = await this.db.contentVersion.updateMany({
      where: { id, state: from },
      data: { ...patch, state: to },
    });
    return r.count === 1;
  }

  async addBlindSolve(rec: BlindSolveRecord) {
    await this.db.contentBlindSolve.create({ data: rec });
  }
  async listBlindSolves(versionId: string) {
    return this.db.contentBlindSolve.findMany({
      where: { versionId },
      orderBy: { createdAt: 'asc' },
    });
  }
  async addNote(rec: NoteRecord) {
    await this.db.contentNote.create({ data: rec });
  }
  async listNotes(versionId: string) {
    return (
      await this.db.contentNote.findMany({ where: { versionId }, orderBy: { createdAt: 'asc' } })
    ).map((n) => ({ ...n, source: n.source as 'human' | 'ai' }));
  }

  async createRelease(rec: ReleaseRecord) {
    await this.db.contentRelease.create({ data: rec });
  }
  async getRelease(id: string) {
    return (await this.db.contentRelease.findUnique({ where: { id } })) ?? undefined;
  }
  async listReleases(subjectId: string) {
    return this.db.contentRelease.findMany({ where: { subjectId }, orderBy: { createdAt: 'asc' } });
  }
  async withdrawRelease(id: string, at: Date) {
    await this.db.contentRelease.update({ where: { id }, data: { withdrawnAt: at } });
  }
  async getPointer(subjectId: string, unitId: string) {
    return (
      (await this.db.contentPointer.findUnique({
        where: { subjectId_unitId: { subjectId, unitId } },
      })) ?? undefined
    );
  }
  async setPointer(rec: PointerRecord) {
    await this.db.contentPointer.upsert({
      where: { subjectId_unitId: { subjectId: rec.subjectId, unitId: rec.unitId } },
      create: rec,
      update: rec,
    });
  }
}
