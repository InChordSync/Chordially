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

export interface DeviceRecord {
  id: string;
  profileId: string;
  createdAt: Date;
  secretHash: string | null;
  revokedAt: Date | null;
}

/** What a profile id means right now (SAD 14.2). An alias is a guest profile that was merged into an account. */
export type ProfileStanding =
  | { kind: 'missing' }
  | { kind: 'alias'; canonicalId: string }
  | { kind: 'active'; accountId: string | null };

export interface AccountRecord {
  id: string;
  email: string;
  passwordHash: string;
  profileId: string;
  failedLogins: number;
  lockedUntil: Date | null;
  createdAt: Date;
}

export interface SessionRecord {
  id: string;
  accountId: string;
  refreshHash: string;
  /** Hashes of refresh tokens this session has already rotated away from, newest last. Presenting one is reuse. */
  retiredHashes: string[];
  rotatedAt: Date | null;
  createdAt: Date;
  lastUsedAt: Date;
  expiresAt: Date;
  revokedAt: Date | null;
  label: string | null;
}

export interface LessonCompletionRecord {
  lessonId: string;
  releaseId: string;
  completedAt: Date;
  stepsDone: number;
  receivedAt: Date;
}

/** How many rotated-away refresh hashes a session remembers. */
export const RETIRED_KEPT = 10;

export type CreateAccountResult = 'created' | 'email_taken' | 'profile_unavailable';
export type MergeResult =
  | { status: 'merged'; canonicalProfileId: string }
  | { status: 'already_merged'; canonicalProfileId: string }
  | { status: 'refused'; reason: 'guest_unavailable' | 'other_account' | 'account_profile' };
export type RotateResult = 'rotated' | 'lost_race';

/** Persistence port. The evidence log and verification table are append-only: no update, no delete. */
export interface Store {
  /** Creates a profile and its first device. Returns false, creating nothing, when the device id is already registered. */
  createProfile(profileId: string, deviceId: string, secretHash?: string): Promise<boolean>;
  profileExists(profileId: string): Promise<boolean>;
  profileStanding(profileId: string): Promise<ProfileStanding>;
  getDevice(deviceId: string): Promise<DeviceRecord | undefined>;
  setDeviceSecret(deviceId: string, secretHash: string): Promise<void>;
  /** Devices of the profile and of every guest profile merged into it. A merged device stays on its guest profile. */
  listDevices(profileId: string): Promise<DeviceRecord[]>;
  /** Revokes a device of this profile or of a guest merged into it. False when it is not theirs or already revoked. */
  revokeDevice(profileId: string, deviceId: string, at: Date): Promise<boolean>;

  /**
   * Creates an account that owns a profile: the given guest profile when it is free (a link, no data moves), otherwise a
   * new empty one. One transaction; the guest profile is locked, so concurrent merges and links serialise.
   */
  createAccount(
    account: Omit<AccountRecord, 'profileId'>,
    profile: { guestProfileId: string } | { newProfileId: string },
  ): Promise<CreateAccountResult>;
  findAccountByEmail(email: string): Promise<AccountRecord | undefined>;
  findAccount(accountId: string): Promise<AccountRecord | undefined>;
  /** Counts a failed sign-in and locks the account when the limit is reached. Atomic. */
  recordLoginFailure(accountId: string, max: number, lockUntil: Date, now: Date): Promise<void>;
  clearLoginFailures(accountId: string): Promise<void>;
  createSession(session: SessionRecord): Promise<void>;
  findSession(sessionId: string): Promise<SessionRecord | undefined>;
  findSessionByRefreshHash(hash: string): Promise<SessionRecord | undefined>;
  /** Replaces the refresh hash only if it is still the one presented: two concurrent refreshes cannot both win. */
  rotateSession(
    sessionId: string,
    presentedHash: string,
    nextHash: string,
    now: Date,
    expiresAt: Date,
  ): Promise<RotateResult>;
  /** Revokes a session of this account. False when it is not this account's or already revoked. */
  revokeSession(accountId: string, sessionId: string, at: Date): Promise<boolean>;
  /** Revokes every live session of the account (except the given one). Returns how many were revoked. */
  revokeSessions(accountId: string, at: Date, exceptSessionId?: string): Promise<number>;
  listSessions(accountId: string, now: Date): Promise<SessionRecord[]>;
  /**
   * Guest to account (SAD 14.2, 15.3), in one transaction under a lock on the guest profile: records the alias. Evidence
   * and devices are not rewritten; reads resolve the alias. The alias primary key makes it happen once, and a repeat
   * reports already_merged.
   */
  mergeGuest(accountId: string, guestProfileId: string, at: Date): Promise<MergeResult>;
  /** Deletes the account, its sessions, every profile it owns (merged guests included) and everything on them. */
  eraseAccount(accountId: string): Promise<{ profiles: number; evidence: number }>;

  /** Records completions once per profile, lesson and release. The earliest completedAt is kept. */
  upsertCompletions(
    profileId: string,
    rows: Omit<LessonCompletionRecord, 'receivedAt'>[],
    receivedAt: Date,
  ): Promise<void>;
  /** The profile's completions, with merged guest profiles included; the profile's own row wins a tie. */
  listCompletions(profileId: string): Promise<LessonCompletionRecord[]>;
  /** When the device credential was registered to this profile, or undefined if it is not registered. */
  /** Registers another device for a profile. Returns false if the device id belongs to another profile. */
  addDevice(profileId: string, deviceId: string): Promise<boolean>;
  deviceRegisteredAt(profileId: string, deviceId: string): Promise<Date | undefined>;
  /**
   * A device of this profile (or of a guest profile merged into it): when it was registered and whether it has been
   * unlinked. Undefined for a device that is not the profile's, however the id was obtained.
   */
  deviceStanding(
    profileId: string,
    deviceId: string,
  ): Promise<{ registeredAt: Date; revokedAt: Date | null } | undefined>;
  /**
   * Evidence this profile (or a merged guest profile) already holds, by evidence id, with its current verification.
   * Never returns another learner's evidence.
   */
  heldEvidence(profileId: string, evidenceIds: string[]): Promise<Map<string, StoredEvidence>>;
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
