import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MemoryPlatformStore } from '../src/platform/memory.platform.store';
import { PrismaPlatformStore } from '../src/platform/prisma.platform.store';
import type { PlatformStore, StaffRecord } from '../src/platform/platform.store';
import { newProfile, startApp } from './helpers';

const url = process.env['TEST_DATABASE_URL'];
const staff = (over: Partial<StaffRecord> = {}): StaffRecord => ({
  id: randomUUID(),
  email: `${randomUUID()}@x.test`,
  passwordHash: 'h',
  totpSecretEnc: null,
  totpLastCounter: null,
  mfaEnrolledAt: null,
  disabledAt: null,
  failedLogins: 0,
  lockedUntil: null,
  createdAt: new Date(),
  ...over,
});

function contract(
  name: string,
  make: () => PlatformStore,
  enabled: boolean,
  close?: () => Promise<void>,
) {
  (enabled ? describe : describe.skip)(`PlatformStore contract: ${name}`, () => {
    // Built in beforeAll: a skipped suite still runs this callback, and there is no database URL then.
    let store: PlatformStore;
    beforeAll(() => {
      store = make();
    });
    afterAll(async () => {
      await close?.();
    });

    it('keeps staff emails unique and updates in place', async () => {
      const s = staff();
      await store.createStaff(s);
      await expect(store.createStaff(staff({ email: s.email }))).rejects.toThrow();
      await store.updateStaff(s.id, { failedLogins: 3 });
      expect((await store.findStaffByEmail(s.email))?.failedLogins).toBe(3);
      expect(await store.findStaff(randomUUID())).toBeUndefined();
    });
    it('stores sessions by token hash and revokes them', async () => {
      const s = staff();
      await store.createStaff(s);
      const session = {
        id: randomUUID(),
        staffId: s.id,
        tokenHash: randomUUID(),
        mfaVerified: false,
        createdAt: new Date(),
        expiresAt: new Date(Date.now() + 1e6),
        revokedAt: null,
      };
      await store.createSession(session);
      await store.updateSession(session.id, { mfaVerified: true });
      expect((await store.findSessionByTokenHash(session.tokenHash))?.mfaVerified).toBe(true);
      await store.revokeSessionsFor(s.id, new Date());
      expect((await store.findSessionByTokenHash(session.tokenHash))?.revokedAt).toBeInstanceOf(
        Date,
      );
    });
    it('revokes an assignment once', async () => {
      const s = staff();
      await store.createStaff(s);
      const a = {
        id: randomUUID(),
        staffId: s.id,
        role: 'editor' as const,
        subjectId: 'mathematics',
        expiresAt: null,
        grantedBy: 'x',
        reason: 'r',
        createdAt: new Date(),
        revokedAt: null,
      };
      await store.addAssignment(a);
      expect(await store.revokeAssignment(a.id, new Date())).toBe(true);
      expect(await store.revokeAssignment(a.id, new Date())).toBe(false);
      expect((await store.listAssignments(s.id))[0]?.revokedAt).toBeInstanceOf(Date);
    });
    it('appends audit events newest first and filters them', async () => {
      const target = randomUUID();
      const base = {
        actorType: 'staff' as const,
        actorId: 'a',
        targetType: 't',
        targetId: target,
        reason: null,
        metadata: { k: 1 },
      };
      await store.appendAudit({ ...base, at: new Date(), action: 'one' });
      await store.appendAudit({ ...base, at: new Date(), action: 'two' });
      const found = await store.searchAudit({ targetId: target, limit: 10 });
      expect(found.map((e) => e.action)).toEqual(['two', 'one']);
      expect(found[0]?.metadata).toEqual({ k: 1 });
      expect(await store.searchAudit({ targetId: target, action: 'one', limit: 10 })).toHaveLength(
        1,
      );
      expect(
        await store.searchAudit({ targetId: target, beforeId: found[0]?.id as number, limit: 10 }),
      ).toHaveLength(1);
      const subject = `subject-${randomUUID().slice(0, 8)}`;
      await store.appendAudit({
        ...base,
        at: new Date(),
        action: 'scoped',
        metadata: { subjectId: subject },
      });
      expect(
        (await store.searchAudit({ subjectId: subject, limit: 10 })).map((e) => e.action),
      ).toEqual(['scoped']);
    });
    it('commits a change and its audit entry together, and keeps neither when the work fails', async () => {
      const target = randomUUID();
      const kept = staff();
      await store.transact(async (tx) => {
        await tx.createStaff(kept);
        await tx.appendAudit({
          at: new Date(),
          actorType: 'system',
          actorId: null,
          action: 'tx.kept',
          targetType: 't',
          targetId: target,
          reason: null,
          metadata: {},
        });
      });
      expect(await store.findStaff(kept.id)).toBeDefined();
      const lost = staff();
      await expect(
        store.transact(async (tx) => {
          await tx.createStaff(lost);
          await tx.appendAudit({
            at: new Date(),
            actorType: 'system',
            actorId: null,
            action: 'tx.lost',
            targetType: 't',
            targetId: target,
            reason: null,
            metadata: {},
          });
          throw new Error('crash between the change and the response');
        }),
      ).rejects.toThrow(/crash/);
      expect(await store.findStaff(lost.id)).toBeUndefined();
      expect(
        (await store.searchAudit({ targetId: target, limit: 10 })).map((e) => e.action),
      ).toEqual(['tx.kept']);
    });
    it('upserts flags', async () => {
      const key = `flag.${randomUUID().slice(0, 8)}`;
      await store.upsertFlag({
        key,
        enabled: true,
        description: 'd',
        updatedAt: new Date(),
        updatedBy: null,
      });
      await store.upsertFlag({
        key,
        enabled: false,
        description: 'd',
        updatedAt: new Date(),
        updatedBy: 'x',
      });
      expect((await store.getFlag(key))?.enabled).toBe(false);
    });
  });
}

let prisma: PrismaPlatformStore | undefined;
contract('memory', () => new MemoryPlatformStore(), true);
contract(
  'postgres',
  () => (prisma = new PrismaPlatformStore(url as string)),
  !!url,
  async () => {
    await prisma?.onModuleDestroy();
  },
);

(url ? describe : describe.skip)('audit log is immutable in PostgreSQL', () => {
  it('refuses UPDATE, DELETE and TRUNCATE even from a direct SQL connection', async () => {
    const { PrismaClient } = await import('@prisma/client');
    const db = new PrismaClient({ datasources: { db: { url: url as string } } });
    try {
      const row = await db.auditEvent.create({
        data: {
          at: new Date(),
          actorType: 'system',
          action: 'x',
          targetType: 't',
          targetId: 'i',
          metadata: {},
        },
      });
      await expect(
        db.$executeRaw`UPDATE "AuditEvent" SET action = 'tampered' WHERE id = ${row.id}`,
      ).rejects.toThrow(/append-only/);
      await expect(db.$executeRaw`DELETE FROM "AuditEvent" WHERE id = ${row.id}`).rejects.toThrow(
        /append-only/,
      );
      await expect(db.$executeRawUnsafe('TRUNCATE "AuditEvent"')).rejects.toThrow(/append-only/);
      expect((await db.auditEvent.findUnique({ where: { id: row.id } }))?.action).toBe('x');
    } finally {
      await db.$disconnect();
    }
  });
});

describe('guest device identity API', () => {
  it('registers a further device, idempotently, and refuses another profile’s device', async () => {
    const { app, http } = await startApp();
    try {
      const a = await newProfile(http);
      const b = await newProfile(http);
      const second = randomUUID();
      const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
      expect(
        (await http().post('/v1/devices').set(auth(a.token)).send({ deviceId: second })).status,
      ).toBe(204);
      expect(
        (await http().post('/v1/devices').set(auth(a.token)).send({ deviceId: second })).status,
      ).toBe(204);
      expect(
        (await http().post('/v1/devices').set(auth(b.token)).send({ deviceId: second })).status,
      ).toBe(409);
      expect(
        (await http().post('/v1/devices').set(auth(b.token)).send({ deviceId: a.deviceId })).status,
      ).toBe(409);
      expect(
        (await http().post('/v1/devices').set(auth(a.token)).send({ deviceId: 'nope' })).status,
      ).toBe(400);
      expect((await http().post('/v1/devices').send({ deviceId: second })).status).toBe(401);
    } finally {
      await app.close();
    }
  });
});
