import type { IngestResponse, IngestResult } from '@chordially/contracts';

/** What the server decided about one uploaded record, as far as the outbox is concerned. */
export interface Settlement {
  evidenceId: string;
  /** Set when the record is parked rather than accepted, so it is never re-sent. */
  rejectedReason?: string;
  /** What the server decided about an accepted record: its own marking, trust level and eligibility. */
  verification?: Verification;
}

/** The server's verdict on one record. The device shows it; it never computes or overrides it. */
export interface Verification {
  serverCorrect?: boolean;
  trust?: 'P' | 'L' | 'X';
  eligibility?: 'eligible' | 'excluded' | 'held';
  reasons?: string[];
}

/** The device's durable queue. The sync code only ever marks records; it never deletes them. */
export interface OutboxStorage<R extends { evidenceId: string }> {
  /** Unsettled records in device-sequence order, at most `limit`. */
  unsynced(limit: number): Promise<R[]>;
  markSynced(results: Settlement[]): Promise<void>;
}

export interface IngestTransport<R> {
  /** Throws an error carrying a numeric `status` for an HTTP failure, and any other error for a network failure. */
  ingest(records: R[]): Promise<IngestResponse>;
}

export type SyncOutcome =
  | 'synced'
  | 'nothing'
  | 'offline'
  | 'unauthorised'
  | 'rate_limited'
  /** The server does not accept this device (not the learner's, or unlinked). The records are kept, not discarded. */
  | 'device_refused';

/** A refusal of the device, not of the record: nothing is wrong with the answer, so it must not be parked as rejected. */
export const isDeviceRefusal = (r: IngestResult) =>
  r.status === 'rejected_malformed' &&
  (r.reasonCode === 'unknown_device' || r.reasonCode === 'device_revoked');

export const statusOf = (error: unknown): number | null => {
  const s = (error as { status?: unknown } | null)?.status;
  return typeof s === 'number' ? s : null;
};

const isRejected = (r: IngestResult) =>
  r.status === 'rejected_malformed' || r.status === 'rejected_conflict';

/**
 * Decides which records of a batch are finished. accepted and duplicate are done; a rejection is final and parked
 * with its reason; an unknown item is final only when the server says it is not retryable. Anything the response
 * does not mention, or mentions without an id, stays queued.
 */
export function planSettlement(
  sentIds: ReadonlySet<string>,
  results: IngestResult[],
): Settlement[] {
  const seen = new Set<string>();
  const out: Settlement[] = [];
  for (const r of results) {
    if (r.evidenceId === null || !sentIds.has(r.evidenceId) || seen.has(r.evidenceId)) continue;
    if ((r.status === 'unknown_item' || r.status === 'release_mismatch') && r.retryable) continue;
    // Stays queued: the device may be re-linked, and the answer must survive until it is.
    if (isDeviceRefusal(r)) continue;
    seen.add(r.evidenceId);
    const rejected =
      isRejected(r) || r.status === 'unknown_item' || r.status === 'release_mismatch';
    const verification: Verification = {
      ...(r.serverCorrect !== undefined ? { serverCorrect: r.serverCorrect } : {}),
      ...(r.trust ? { trust: r.trust } : {}),
      ...(r.eligibility ? { eligibility: r.eligibility } : {}),
      ...(r.reasons ? { reasons: r.reasons } : {}),
    };
    out.push({
      evidenceId: r.evidenceId,
      ...(rejected ? { rejectedReason: r.reasonCode ?? r.status } : {}),
      // A duplicate repeats the original verdict; either way the verdict is what the server last said.
      ...(!rejected && Object.keys(verification).length > 0 ? { verification } : {}),
    });
  }
  return out;
}

export interface SyncOptions {
  batchSize: number;
  /** Safety valve against a server that keeps answering without settling anything. */
  maxRounds?: number;
}

/**
 * Uploads the outbox in batches and is safe to run at any time, any number of times: the server de-duplicates by
 * evidence id, so a lost response only costs a resend. Evidence is never discarded here, whatever the server says.
 */
export async function syncOutbox<R extends { evidenceId: string }>(
  storage: OutboxStorage<R>,
  transport: IngestTransport<R>,
  options: SyncOptions,
): Promise<SyncOutcome> {
  let settledTotal = 0;
  for (let round = 0; round < (options.maxRounds ?? 1000); round += 1) {
    const batch = await storage.unsynced(options.batchSize);
    if (batch.length === 0) return settledTotal > 0 ? 'synced' : 'nothing';
    try {
      const response = await transport.ingest(batch);
      const settled = planSettlement(new Set(batch.map((b) => b.evidenceId)), response.results);
      await storage.markSynced(settled);
      if (response.results.some(isDeviceRefusal)) return 'device_refused';
      // The rest of the batch is retryable: stop rather than resend it in a tight loop.
      if (settled.length === 0) return settledTotal > 0 ? 'synced' : 'nothing';
      settledTotal += settled.length;
    } catch (error) {
      const status = statusOf(error);
      if (status === 401) return 'unauthorised';
      if (status === 429) return 'rate_limited';
      if (status !== null && status >= 400 && status < 500) {
        // A request the server will never accept (for example a batch it cannot parse): park it with the status.
        await storage.markSynced(
          batch.map((b) => ({ evidenceId: b.evidenceId, rejectedReason: `http_${status}` })),
        );
        continue;
      }
      return 'offline';
    }
  }
  return 'synced';
}
