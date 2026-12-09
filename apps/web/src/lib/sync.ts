import { MAX_EVIDENCE_BATCH } from '@chordially/contracts';
import { ApiError } from './api';
import type { ApiClient } from './api';
import type { LocalStore } from './db';

export type SyncOutcome = 'synced' | 'nothing' | 'offline' | 'unauthorised';

/** Uploads the outbox in batches. Safe to retry: the server de-duplicates by evidence id. */
export async function syncOutbox(store: LocalStore, api: ApiClient): Promise<SyncOutcome> {
  let sent = 0;
  for (;;) {
    const batch = await store.unsynced(MAX_EVIDENCE_BATCH);
    if (batch.length === 0) return sent > 0 ? 'synced' : 'nothing';
    try {
      const response = await api.ingest({
        records: batch.map(
          ({ correct: _c, misconceptionId: _m, synced: _s, rejectedReason: _r, ...record }) =>
            record,
        ),
      });
      // unknown_item with retryable=true stays queued (the pack may not have reached the server yet).
      // Every other outcome is final: accepted, duplicate, or rejected (parked with its reason).
      const sentIds = new Set(batch.map((b) => b.evidenceId));
      const settled = response.results.flatMap((r) =>
        r.evidenceId === null ||
        !sentIds.has(r.evidenceId) ||
        (r.status === 'unknown_item' && r.retryable)
          ? []
          : [
              {
                evidenceId: r.evidenceId,
                ...(r.status.startsWith('rejected') || r.status === 'unknown_item'
                  ? { rejectedReason: r.reasonCode ?? r.status }
                  : {}),
              },
            ],
      );
      await store.markSynced(settled);
      // Everything left in the batch is retryable: stop now rather than resend it in a tight loop.
      if (settled.length === 0) return sent > 0 ? 'synced' : 'nothing';
      sent += settled.length;
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) return 'unauthorised';
      if (
        error instanceof ApiError &&
        error.status >= 400 &&
        error.status < 500 &&
        error.status !== 429
      ) {
        // A request the server will never accept: park the batch instead of retrying forever.
        await store.markSynced(
          batch.map((b) => ({ evidenceId: b.evidenceId, rejectedReason: `http_${error.status}` })),
        );
        continue;
      }
      return 'offline';
    }
  }
}
