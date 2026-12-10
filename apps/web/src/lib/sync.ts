import { MAX_EVIDENCE_BATCH } from '@chordially/contracts';
import { syncOutbox as run } from '@chordially/offline-sync';
import type { SyncOutcome } from '@chordially/offline-sync';
import type { ApiClient } from './api';
import type { LocalEvidence, LocalStore } from './db';

export type { SyncOutcome };

/** Local-only fields never leave the device: the server marks and decides for itself. */
const toWire = ({
  correct: _c,
  misconceptionId: _m,
  synced: _s,
  rejectedReason: _r,
  verification: _v,
  ...record
}: LocalEvidence) => record;

/** Uploads the outbox in batches. The queueing and settlement rules live in @chordially/offline-sync. */
export function syncOutbox(store: LocalStore, api: ApiClient): Promise<SyncOutcome> {
  return run(
    { unsynced: (n) => store.unsynced(n), markSynced: (r) => store.markSynced(r) },
    { ingest: (records: LocalEvidence[]) => api.ingest({ records: records.map(toWire) }) },
    { batchSize: MAX_EVIDENCE_BATCH },
  );
}
