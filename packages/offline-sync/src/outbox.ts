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
  /** No answer at all: the network is down or the request never arrived. */
  | 'offline'
  /** The server answered with a temporary failure (5xx, 408): nothing was decided, everything stays queued. */
  | 'server_error'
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

/** Outcomes after which nothing was decided and the same records should be sent again later. */
export const RETRYABLE_OUTCOMES: readonly SyncOutcome[] = [
  'offline',
  'server_error',
  'rate_limited',
];

/** An HTTP status that means "this request will never be accepted", as opposed to a temporary failure. */
const isPermanent = (status: number | null) =>
  status !== null &&
  status >= 400 &&
  status < 500 &&
  status !== 401 &&
  status !== 408 &&
  status !== 429;

const failureOutcome = (status: number | null): SyncOutcome =>
  status === 401
    ? 'unauthorised'
    : status === 429
      ? 'rate_limited'
      : status === null
        ? 'offline'
        : 'server_error';

/**
 * Uploads the outbox in batches and is safe to run at any time, any number of times: the server de-duplicates by
 * evidence id, so a lost response only costs a resend. Evidence is never discarded here, whatever the server says.
 *
 * A batch the server refuses outright (a 4xx other than 401, 408 and 429) is not parked as a whole: each of its
 * records is sent on its own, so only a record the server refuses by itself is parked, and the valid answers that
 * happened to share its batch are still delivered.
 */
export async function syncOutbox<R extends { evidenceId: string }>(
  storage: OutboxStorage<R>,
  transport: IngestTransport<R>,
  options: SyncOptions,
): Promise<SyncOutcome> {
  let settledTotal = 0;
  /** Sends records and settles what the server decided. Returns the settled count, or an outcome that ends the run. */
  const send = async (records: R[]): Promise<number | SyncOutcome> => {
    try {
      const response = await transport.ingest(records);
      const settled = planSettlement(new Set(records.map((b) => b.evidenceId)), response.results);
      await storage.markSynced(settled);
      if (response.results.some(isDeviceRefusal)) return 'device_refused';
      return settled.length;
    } catch (error) {
      const status = statusOf(error);
      if (!isPermanent(status)) return failureOutcome(status);
      if (records.length === 1) {
        // Refused on its own: this record can never be accepted. Park it with the status; it is kept, not deleted.
        await storage.markSynced([
          { evidenceId: (records[0] as R).evidenceId, rejectedReason: `http_${status}` },
        ]);
        return 1;
      }
      let count = 0;
      for (const r of records) {
        const one = await send([r]);
        if (typeof one !== 'number') return one;
        count += one;
      }
      return count;
    }
  };
  for (let round = 0; round < (options.maxRounds ?? 1000); round += 1) {
    const batch = await storage.unsynced(options.batchSize);
    if (batch.length === 0) return settledTotal > 0 ? 'synced' : 'nothing';
    const result = await send(batch);
    if (typeof result !== 'number') return result;
    // The rest of the batch is retryable: stop rather than resend it in a tight loop.
    if (result === 0) return settledTotal > 0 ? 'synced' : 'nothing';
    settledTotal += result;
  }
  return 'synced';
}

export interface RetryPolicy {
  /** Delay before the first retry. */
  baseMs: number;
  /** No single wait is longer than this. */
  maxMs: number;
  /** Automatic retries per episode; after this, sending waits for the next trigger (reconnect, new answer, Sync now). */
  maxAttempts: number;
}
export const DEFAULT_RETRY: RetryPolicy = { baseMs: 2_000, maxMs: 300_000, maxAttempts: 8 };

/**
 * When to try again after the `attempt`-th consecutive retryable failure (1-based), or null when the automatic retries
 * for this episode are used up. Exponential with "equal jitter", so devices that went offline together do not all come
 * back at the same instant, and never shorter than half the exponential step.
 */
export function retryDelay(
  attempt: number,
  policy: RetryPolicy = DEFAULT_RETRY,
  random: () => number = Math.random,
): number | null {
  if (attempt < 1 || attempt > policy.maxAttempts) return null;
  const step = Math.min(policy.maxMs, policy.baseMs * 2 ** (attempt - 1));
  return Math.round(step / 2 + random() * (step / 2));
}
