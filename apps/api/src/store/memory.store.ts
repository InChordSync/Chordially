import type { IngestOutcome, NewEvidence, Store, StoredEvidence } from './store';

/** In-memory store for tests and demos. Mirrors the Postgres semantics, including co-received batches. */
export class MemoryStore implements Store {
  private profiles = new Set<string>();
  private evidence: StoredEvidence[] = [];
  private batchSeq = 0;
  private ingestSeq = 0;

  async createProfile(profileId: string) {
    this.profiles.add(profileId);
  }
  async profileExists(profileId: string) {
    return this.profiles.has(profileId);
  }
  async ping() {}

  async ingest(
    profileId: string,
    batchId: string,
    records: NewEvidence[],
    receivedAt: Date,
  ): Promise<IngestOutcome> {
    const outcome: IngestOutcome = { batchId, inserted: [], duplicates: [], conflicts: [] };
    this.batchSeq += 1;
    for (const r of records) {
      const existing = this.evidence.find((e) => e.evidenceId === r.evidenceId);
      if (existing) {
        (existing.profileId === profileId ? outcome.duplicates : outcome.conflicts).push(
          r.evidenceId,
        );
        continue;
      }
      this.ingestSeq += 1;
      this.evidence.push({
        ...r,
        profileId,
        batchId,
        batchSeq: this.batchSeq,
        ingestSeq: this.ingestSeq,
        receivedAt,
      });
      outcome.inserted.push(r.evidenceId);
    }
    return outcome;
  }

  async listEvidence(profileId: string) {
    return this.evidence
      .filter((e) => e.profileId === profileId)
      .sort((a, b) => a.ingestSeq - b.ingestSeq);
  }
}
