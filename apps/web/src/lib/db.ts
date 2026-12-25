import { openDB } from 'idb';
import type { DBSchema, IDBPDatabase } from 'idb';
import type { EvidenceRecord } from '@chordially/contracts';
import type { Verification } from '@chordially/offline-sync';

export interface LocalEvidence extends EvidenceRecord {
  /** Marked on this device. The server re-marks and is authoritative. */
  correct: boolean;
  misconceptionId: string | null;
  synced: 0 | 1;
  /** Set when the server rejected the record, so it is not re-sent forever. */
  rejectedReason?: string;
  /** The server's own marking, trust and eligibility, once it has accepted the record. Display only. */
  verification?: Verification;
}

interface Schema extends DBSchema {
  kv: { key: string; value: unknown };
  evidence: {
    key: string;
    value: LocalEvidence;
    indexes: { 'by-synced': number; 'by-seq': number };
  };
}

export type AppDb = IDBPDatabase<Schema>;

export function openAppDb(name = 'chordially'): Promise<AppDb> {
  return openDB<Schema>(name, 1, {
    upgrade(db) {
      db.createObjectStore('kv');
      const ev = db.createObjectStore('evidence', { keyPath: 'evidenceId' });
      ev.createIndex('by-synced', 'synced');
      ev.createIndex('by-seq', 'deviceSeq');
    },
  });
}

/** The offline outbox and local learner state. Everything the app needs to work without a network. */
/** Reasons the server gave for turning an answer away because of its device, not the answer. */
export const DEVICE_REFUSALS = ['unknown_device', 'device_revoked'];

export class LocalStore {
  constructor(private readonly db: AppDb) {}

  async get<T>(key: string): Promise<T | undefined> {
    return (await this.db.get('kv', key)) as T | undefined;
  }
  /**
   * The value for a key, creating it if there is none, in one transaction: two callers (two tabs, or one app starting
   * twice) cannot each create a different value. Used for the device identity, which must never fork.
   */
  async getOrInit<T>(key: string, make: () => T): Promise<T> {
    const tx = this.db.transaction('kv', 'readwrite');
    const existing = (await tx.store.get(key)) as T | undefined;
    if (existing !== undefined) {
      await tx.done;
      return existing;
    }
    const value = make();
    await tx.store.put(value, key);
    await tx.done;
    return value;
  }
  async set(key: string, value: unknown) {
    await this.db.put('kv', value, key);
  }
  async del(key: string) {
    await this.db.delete('kv', key);
  }

  /**
   * Forgets this learner on this device: answers already saved to the server, the learner's activity and every credential.
   * Answers the server has not yet accepted are never discarded here: signing out waits until they are saved. Only the
   * learner's own, explicit deletion of their account passes `includeUnsynced`, because there is nowhere left to send them.
   * The downloaded pack and keys are content, not personal, and stay so the device still works offline afterwards.
   */
  async clearPersonal(opts: { includeUnsynced: boolean }) {
    const tx = this.db.transaction(['kv', 'evidence'], 'readwrite');
    const rows = await tx.objectStore('evidence').getAll();
    if (!opts.includeUnsynced && rows.some((r) => r.synced === 0))
      throw new Error('Answers that have not synced would be lost');
    for (const row of rows) await tx.objectStore('evidence').delete(row.evidenceId);
    for (const key of ['profile', 'deviceId', 'deviceSeq', 'learner', 'accountHint'])
      await tx.objectStore('kv').delete(key);
    // What was done in the other subjects belongs to the same learner and goes with them.
    for (const key of await tx.objectStore('kv').getAllKeys())
      if (typeof key === 'string' && key.startsWith('learner:'))
        await tx.objectStore('kv').delete(key);
    await tx.done;
  }

  async nextSeq(): Promise<number> {
    const tx = this.db.transaction('kv', 'readwrite');
    const current = ((await tx.store.get('deviceSeq')) as number | undefined) ?? 0;
    await tx.store.put(current + 1, 'deviceSeq');
    await tx.done;
    return current;
  }

  async addEvidence(record: LocalEvidence) {
    await this.db.put('evidence', record);
  }
  async allEvidence(): Promise<LocalEvidence[]> {
    return (await this.db.getAllFromIndex('evidence', 'by-seq')).sort(
      (a, b) => a.deviceSeq - b.deviceSeq,
    );
  }
  async unsynced(limit: number): Promise<LocalEvidence[]> {
    const rows = await this.db.getAllFromIndex('evidence', 'by-synced', 0);
    return rows.sort((a, b) => a.deviceSeq - b.deviceSeq).slice(0, limit);
  }
  async getEvidence(evidenceId: string): Promise<LocalEvidence | undefined> {
    return this.db.get('evidence', evidenceId);
  }
  async markSynced(
    results: { evidenceId: string; rejectedReason?: string; verification?: Verification }[],
  ) {
    const tx = this.db.transaction('evidence', 'readwrite');
    for (const r of results) {
      const row = await tx.store.get(r.evidenceId);
      if (row)
        await tx.store.put({
          ...row,
          synced: 1,
          ...(r.rejectedReason ? { rejectedReason: r.rejectedReason } : {}),
          ...(r.verification ? { verification: r.verification } : {}),
        });
    }
    await tx.done;
  }
  /**
   * Gives every answer the server has not accepted to a new device identity, in the order it was made, and makes that
   * identity this device's own. Nothing is deleted and no answer is re-marked here: the server checks that the new
   * device belongs to the signed-in learner and marks, trusts or refuses each answer itself. Answers the server has
   * already settled keep their verdict and are never queued again. Answers the server turned away only because of
   * their device (and never for being wrong) are queued again too.
   */
  async restampUnsynced(deviceId: string): Promise<number> {
    const tx = this.db.transaction(['kv', 'evidence'], 'readwrite');
    const rows = (await tx.objectStore('evidence').getAll())
      .filter((r) => r.synced === 0 || DEVICE_REFUSALS.includes(r.rejectedReason ?? ''))
      .sort((a, b) => a.deviceSeq - b.deviceSeq);
    let seq = ((await tx.objectStore('kv').get('deviceSeq')) as number | undefined) ?? 0;
    for (const row of rows) {
      const { rejectedReason: _r, verification: _v, ...rest } = row;
      await tx.objectStore('evidence').put({ ...rest, deviceId, deviceSeq: seq, synced: 0 });
      seq += 1;
    }
    await tx.objectStore('kv').put(seq, 'deviceSeq');
    await tx.objectStore('kv').put(deviceId, 'deviceId');
    await tx.done;
    return rows.length;
  }
  /** Queues again the answers refused only because their subject had not been bought on the sending account. */
  async requeueLocked(): Promise<number> {
    const tx = this.db.transaction('evidence', 'readwrite');
    let n = 0;
    for (const row of await tx.store.getAll()) {
      if (row.rejectedReason !== 'subject_locked') continue;
      const { rejectedReason: _r, verification: _v, ...rest } = row;
      await tx.store.put({ ...rest, synced: 0 });
      n += 1;
    }
    await tx.done;
    return n;
  }
  /** Answers still waiting that name a device other than this one (left by an earlier identity). */
  async strayCount(deviceId: string): Promise<number> {
    return (await this.db.getAll('evidence')).filter(
      (r) =>
        r.deviceId !== deviceId &&
        (r.synced === 0 || DEVICE_REFUSALS.includes(r.rejectedReason ?? '')),
    ).length;
  }
  async markAllUnsynced() {
    const tx = this.db.transaction('evidence', 'readwrite');
    for (const row of await tx.store.getAll()) {
      const { rejectedReason: _r, verification: _v, ...rest } = row;
      await tx.store.put({ ...rest, synced: 0 });
    }
    await tx.done;
  }
}
