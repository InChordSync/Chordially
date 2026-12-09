import type { MasteryState } from '@chordially/contracts';
import type {
  IngestOutcome,
  NewRecord,
  Store,
  StoredEvidence,
  TransitionRow,
  VerificationRow,
} from './store';

interface Row extends Omit<StoredEvidence, 'verification'> {
  verifications: VerificationRow[];
}

/** In-memory store for tests and demos. Mirrors the Postgres semantics, including co-received batches. */
export class MemoryStore implements Store {
  private profiles = new Map<string, Map<string, Date>>();
  private evidence: Row[] = [];
  private transitions: (TransitionRow & { profileId: string })[] = [];
  private batchSeq = 0;
  private ingestSeq = 0;

  constructor(private readonly now: () => Date = () => new Date()) {}

  async createProfile(profileId: string, deviceId: string) {
    this.profiles.set(profileId, new Map([[deviceId, this.now()]]));
  }
  async profileExists(profileId: string) {
    return this.profiles.has(profileId);
  }
  async addDevice(profileId: string, deviceId: string) {
    const owner = [...this.profiles.entries()].find(([, d]) => d.has(deviceId));
    if (owner && owner[0] !== profileId) return false;
    if (!owner) this.profiles.get(profileId)?.set(deviceId, this.now());
    return true;
  }
  async deviceRegisteredAt(profileId: string, deviceId: string) {
    return this.profiles.get(profileId)?.get(deviceId);
  }
  private exposures: { profileId: string; experimentKey: string; variant: string; at: Date }[] = [];
  async recordExposure(profileId: string, experimentKey: string, variant: string, at: Date) {
    if (this.exposures.some((e) => e.profileId === profileId && e.experimentKey === experimentKey))
      return false;
    this.exposures.push({ profileId, experimentKey, variant, at });
    return true;
  }
  async listExposures(profileId: string) {
    return this.exposures
      .filter((e) => e.profileId === profileId)
      .map(({ experimentKey, variant, at }) => ({ experimentKey, variant, at }));
  }
  async ping() {}

  async countEvidenceSince(profileId: string, since: Date) {
    return this.evidence.filter((e) => e.profileId === profileId && e.receivedAt >= since).length;
  }

  async ingest(
    profileId: string,
    batchId: string,
    records: NewRecord[],
    receivedAt: Date,
  ): Promise<IngestOutcome> {
    const outcome: IngestOutcome = { batchId, inserted: [], duplicates: [], conflicts: [] };
    this.batchSeq += 1;
    for (const { evidence, verification } of records) {
      const existing = this.evidence.find((e) => e.evidenceId === evidence.evidenceId);
      if (existing) {
        const same =
          existing.profileId === profileId && existing.payloadHash === evidence.payloadHash;
        (same ? outcome.duplicates : outcome.conflicts).push(evidence.evidenceId);
        continue;
      }
      this.ingestSeq += 1;
      this.evidence.push({
        ...evidence,
        profileId,
        batchId,
        batchSeq: this.batchSeq,
        ingestSeq: this.ingestSeq,
        receivedAt,
        verifications: [verification],
      });
      outcome.inserted.push(evidence.evidenceId);
    }
    return outcome;
  }

  async appendVerification(evidenceId: string, row: VerificationRow) {
    const found = this.evidence.find((e) => e.evidenceId === evidenceId);
    if (!found) throw new Error('unknown evidence');
    found.verifications.push(row);
  }

  async listEvidence(profileId: string): Promise<StoredEvidence[]> {
    return this.evidence
      .filter((e) => e.profileId === profileId)
      .sort((a, b) => a.ingestSeq - b.ingestSeq)
      .map(({ verifications, ...rest }) => ({
        ...rest,
        verification: verifications[verifications.length - 1] as VerificationRow,
      }));
  }

  async lastStates(profileId: string) {
    const out = new Map<string, MasteryState>();
    for (const t of this.transitions.filter((x) => x.profileId === profileId))
      out.set(t.objectiveId, t.toState);
    return out;
  }
  async appendTransitions(profileId: string, rows: TransitionRow[]) {
    for (const r of rows) this.transitions.push({ ...r, profileId });
  }
  async listTransitions(profileId: string) {
    return this.transitions.filter((t) => t.profileId === profileId);
  }
}
