import type { ExperienceMode, TrustLevel } from '@chordially/contracts';

export interface NewEvidence {
  evidenceId: string;
  deviceId: string;
  deviceSeq: number;
  itemId: string;
  packVersion: string;
  mode: ExperienceMode;
  response: string;
  correct: boolean;
  misconceptionId: string | null;
  trust: TrustLevel;
  assisted: boolean;
  guessed: boolean;
  claimedAt: Date;
}
export interface StoredEvidence extends NewEvidence {
  profileId: string;
  batchId: string;
  batchSeq: number;
  ingestSeq: number;
  receivedAt: Date;
}
export interface IngestOutcome {
  batchId: string;
  inserted: string[];
  /** Already stored for this profile: a retry. */
  duplicates: string[];
  /** The evidence id belongs to a different profile. */
  conflicts: string[];
}

/** Persistence port. The evidence log is append-only: there is no update or delete. */
export interface Store {
  createProfile(profileId: string, deviceId: string): Promise<void>;
  profileExists(profileId: string): Promise<boolean>;
  ingest(
    profileId: string,
    batchId: string,
    records: NewEvidence[],
    receivedAt: Date,
  ): Promise<IngestOutcome>;
  listEvidence(profileId: string): Promise<StoredEvidence[]>;
  ping(): Promise<void>;
}
