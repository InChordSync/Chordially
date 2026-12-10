import type {
  EligibilityStatus,
  ExperienceMode,
  MasteryState,
  TrustLevel,
} from '@chordially/contracts';

/** What the device reported, plus the server's own marking of it. */
export interface NewEvidence {
  evidenceId: string;
  payloadHash: string;
  deviceId: string;
  deviceSeq: number;
  itemId: string;
  packVersion: string;
  /** The release the record was answered under, when the device said (SAD: exact release association). */
  releaseId: string | null;
  mode: ExperienceMode;
  response: string;
  presentedAt: Date;
  claimedAt: Date;
  activeMs: number;
  deviceNow: Date | null;
  assisted: boolean;
  guessed: boolean;
  clientMark: boolean | null;
  /** Server re-mark (effective mark). */
  correct: boolean;
  misconceptionId: string | null;
}

export interface VerificationRow {
  rulesVersion: string;
  verifiedAt: Date;
  trustLevel: TrustLevel;
  status: EligibilityStatus;
  reasons: string[];
  lowerBound: Date;
  upperBound: Date;
}

export interface NewRecord {
  evidence: NewEvidence;
  verification: VerificationRow;
}

export interface StoredEvidence extends NewEvidence {
  profileId: string;
  batchId: string;
  batchSeq: number;
  ingestSeq: number;
  receivedAt: Date;
  /** The latest (effective) verification row. */
  verification: VerificationRow;
}

export interface IngestOutcome {
  batchId: string;
  inserted: string[];
  /** Same id, same payload: a retry. */
  duplicates: string[];
  /** Same id with a different payload, or an id owned by another profile. The original is kept. */
  conflicts: string[];
}

export interface TransitionRow {
  objectiveId: string;
  fromState: MasteryState;
  toState: MasteryState;
  reasonCode: string;
  trigger: string;
  paramsVersion: string;
  at: Date;
}

/** Persistence port. The evidence log and verification table are append-only: no update, no delete. */
export interface Store {
  createProfile(profileId: string, deviceId: string): Promise<void>;
  profileExists(profileId: string): Promise<boolean>;
  /** When the device credential was registered to this profile, or undefined if it is not registered. */
  /** Registers another device for a profile. Returns false if the device id belongs to another profile. */
  addDevice(profileId: string, deviceId: string): Promise<boolean>;
  deviceRegisteredAt(profileId: string, deviceId: string): Promise<Date | undefined>;
  countEvidenceSince(profileId: string, since: Date): Promise<number>;
  ingest(
    profileId: string,
    batchId: string,
    records: NewRecord[],
    receivedAt: Date,
  ): Promise<IngestOutcome>;
  /** Appends a new verification row (re-verification, or an audited release of a held record). */
  appendVerification(evidenceId: string, row: VerificationRow): Promise<void>;
  listEvidence(profileId: string): Promise<StoredEvidence[]>;
  lastStates(profileId: string): Promise<Map<string, MasteryState>>;
  appendTransitions(profileId: string, rows: TransitionRow[]): Promise<void>;
  listTransitions(profileId: string): Promise<(TransitionRow & { profileId: string })[]>;
  /** Records an experiment exposure once per profile and experiment. Returns false if already recorded. */
  recordExposure(
    profileId: string,
    experimentKey: string,
    variant: string,
    at: Date,
  ): Promise<boolean>;
  listExposures(profileId: string): Promise<{ experimentKey: string; variant: string; at: Date }[]>;
  ping(): Promise<void>;
}
