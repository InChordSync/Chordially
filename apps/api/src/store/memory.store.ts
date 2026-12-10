import type { MasteryState } from '@chordially/contracts';
import { RETIRED_KEPT } from './store';
import type {
  AccountRecord,
  CreateAccountResult,
  DeviceRecord,
  IngestOutcome,
  LessonCompletionRecord,
  MergeResult,
  ProfileStanding,
  RotateResult,
  SessionRecord,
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
  private profiles = new Set<string>();
  private devices = new Map<string, DeviceRecord>();
  private accounts = new Map<string, AccountRecord>();
  private sessions = new Map<string, SessionRecord>();
  private aliases = new Map<string, { canonicalId: string; accountId: string; mergedAt: Date }>();
  private completions = new Map<string, LessonCompletionRecord & { profileId: string }>();
  private evidence: Row[] = [];
  private transitions: (TransitionRow & { profileId: string })[] = [];
  private batchSeq = 0;
  private ingestSeq = 0;

  constructor(private readonly now: () => Date = () => new Date()) {}

  /** The profile and every guest profile merged into it. */
  private family(profileId: string): Set<string> {
    const out = new Set([profileId]);
    for (const [alias, a] of this.aliases) if (a.canonicalId === profileId) out.add(alias);
    return out;
  }

  async createProfile(profileId: string, deviceId: string, secretHash?: string) {
    if (this.devices.has(deviceId)) return false;
    this.profiles.add(profileId);
    this.devices.set(deviceId, {
      id: deviceId,
      profileId,
      createdAt: this.now(),
      secretHash: secretHash ?? null,
      revokedAt: null,
    });
    return true;
  }
  async profileExists(profileId: string) {
    return this.profiles.has(profileId);
  }
  async profileStanding(profileId: string): Promise<ProfileStanding> {
    if (!this.profiles.has(profileId)) return { kind: 'missing' };
    const alias = this.aliases.get(profileId);
    if (alias) return { kind: 'alias', canonicalId: alias.canonicalId };
    const account = [...this.accounts.values()].find((a) => a.profileId === profileId);
    return { kind: 'active', accountId: account?.id ?? null };
  }
  async addDevice(profileId: string, deviceId: string) {
    const owner = this.devices.get(deviceId);
    if (owner) return this.family(profileId).has(owner.profileId);
    if (!this.profiles.has(profileId)) return true;
    this.devices.set(deviceId, {
      id: deviceId,
      profileId,
      createdAt: this.now(),
      secretHash: null,
      revokedAt: null,
    });
    return true;
  }
  async deviceRegisteredAt(profileId: string, deviceId: string) {
    const d = this.devices.get(deviceId);
    return d && this.family(profileId).has(d.profileId) ? d.createdAt : undefined;
  }
  async deviceStanding(profileId: string, deviceId: string) {
    const d = this.devices.get(deviceId);
    return d && this.family(profileId).has(d.profileId)
      ? { registeredAt: d.createdAt, revokedAt: d.revokedAt }
      : undefined;
  }
  async heldEvidence(profileId: string, evidenceIds: string[]) {
    const family = this.family(profileId);
    const wanted = new Set(evidenceIds);
    const out = new Map<string, StoredEvidence>();
    for (const { verifications, ...e } of this.evidence)
      if (wanted.has(e.evidenceId) && family.has(e.profileId))
        out.set(e.evidenceId, {
          ...e,
          verification: verifications[verifications.length - 1] as VerificationRow,
        });
    return out;
  }
  async getDevice(deviceId: string) {
    const d = this.devices.get(deviceId);
    return d && { ...d };
  }
  async setDeviceSecret(deviceId: string, secretHash: string) {
    const d = this.devices.get(deviceId);
    if (d) d.secretHash = secretHash;
  }
  async listDevices(profileId: string) {
    const family = this.family(profileId);
    return [...this.devices.values()].filter((d) => family.has(d.profileId)).map((d) => ({ ...d }));
  }
  async revokeDevice(profileId: string, deviceId: string, at: Date) {
    const d = this.devices.get(deviceId);
    if (!d || !this.family(profileId).has(d.profileId) || d.revokedAt) return false;
    d.revokedAt = at;
    return true;
  }

  async createAccount(
    account: Omit<AccountRecord, 'profileId'>,
    profile: { guestProfileId: string } | { newProfileId: string },
  ): Promise<CreateAccountResult> {
    if ([...this.accounts.values()].some((a) => a.email === account.email)) return 'email_taken';
    let profileId: string;
    if ('guestProfileId' in profile) {
      profileId = profile.guestProfileId;
      const free =
        this.profiles.has(profileId) &&
        !this.aliases.has(profileId) &&
        ![...this.accounts.values()].some((a) => a.profileId === profileId);
      if (!free) return 'profile_unavailable';
    } else {
      profileId = profile.newProfileId;
      this.profiles.add(profileId);
    }
    this.accounts.set(account.id, { ...account, profileId });
    return 'created';
  }
  async findAccountByEmail(email: string) {
    const a = [...this.accounts.values()].find((x) => x.email === email);
    return a && { ...a };
  }
  async findAccount(accountId: string) {
    const a = this.accounts.get(accountId);
    return a && { ...a };
  }
  async recordLoginFailure(accountId: string, max: number, lockUntil: Date, now: Date) {
    const a = this.accounts.get(accountId);
    if (!a) return;
    if (a.lockedUntil && a.lockedUntil <= now) {
      a.lockedUntil = null;
      a.failedLogins = 0;
    }
    a.failedLogins += 1;
    if (a.failedLogins >= max) {
      a.lockedUntil = lockUntil;
      a.failedLogins = 0;
    }
  }
  async clearLoginFailures(accountId: string) {
    const a = this.accounts.get(accountId);
    if (a) {
      a.failedLogins = 0;
      a.lockedUntil = null;
    }
  }
  async createSession(session: SessionRecord) {
    this.sessions.set(session.id, { ...session });
  }
  async findSession(sessionId: string) {
    const x = this.sessions.get(sessionId);
    return x && { ...x };
  }
  async findSessionByRefreshHash(hash: string) {
    const x = [...this.sessions.values()].find(
      (s) => s.refreshHash === hash || s.retiredHashes.includes(hash),
    );
    return x && { ...x };
  }
  async rotateSession(
    sessionId: string,
    presentedHash: string,
    nextHash: string,
    now: Date,
    expiresAt: Date,
  ): Promise<RotateResult> {
    const x = this.sessions.get(sessionId);
    if (!x || x.revokedAt || x.refreshHash !== presentedHash) return 'lost_race';
    x.retiredHashes = [...x.retiredHashes, x.refreshHash].slice(-RETIRED_KEPT);
    x.refreshHash = nextHash;
    x.rotatedAt = now;
    x.lastUsedAt = now;
    x.expiresAt = expiresAt;
    return 'rotated';
  }
  async revokeSession(accountId: string, sessionId: string, at: Date) {
    const x = this.sessions.get(sessionId);
    if (!x || x.accountId !== accountId || x.revokedAt) return false;
    x.revokedAt = at;
    return true;
  }
  async revokeSessions(accountId: string, at: Date, exceptSessionId?: string) {
    let n = 0;
    for (const x of this.sessions.values())
      if (x.accountId === accountId && !x.revokedAt && x.id !== exceptSessionId) {
        x.revokedAt = at;
        n += 1;
      }
    return n;
  }
  async listSessions(accountId: string, now: Date) {
    return [...this.sessions.values()]
      .filter((x) => x.accountId === accountId && !x.revokedAt && x.expiresAt > now)
      .map((x) => ({ ...x }));
  }

  async mergeGuest(accountId: string, guestProfileId: string, at: Date): Promise<MergeResult> {
    const account = this.accounts.get(accountId);
    if (!account) return { status: 'refused', reason: 'guest_unavailable' };
    const canonicalProfileId = account.profileId;
    if (guestProfileId === canonicalProfileId)
      return { status: 'already_merged', canonicalProfileId };
    if (!this.profiles.has(guestProfileId))
      return { status: 'refused', reason: 'guest_unavailable' };
    const alias = this.aliases.get(guestProfileId);
    if (alias)
      return alias.accountId === accountId
        ? { status: 'already_merged', canonicalProfileId }
        : { status: 'refused', reason: 'other_account' };
    if ([...this.accounts.values()].some((a) => a.profileId === guestProfileId))
      return { status: 'refused', reason: 'account_profile' };
    this.aliases.set(guestProfileId, { canonicalId: canonicalProfileId, accountId, mergedAt: at });
    return { status: 'merged', canonicalProfileId };
  }

  async eraseAccount(accountId: string) {
    const account = this.accounts.get(accountId);
    if (!account) return { profiles: 0, evidence: 0 };
    const gone = this.family(account.profileId);
    const before = this.evidence.length;
    this.evidence = this.evidence.filter((e) => !gone.has(e.profileId));
    this.transitions = this.transitions.filter((t) => !gone.has(t.profileId));
    this.exposures = this.exposures.filter((e) => !gone.has(e.profileId));
    for (const [id, d] of this.devices) if (gone.has(d.profileId)) this.devices.delete(id);
    for (const [k, c] of this.completions) if (gone.has(c.profileId)) this.completions.delete(k);
    for (const id of gone) {
      this.profiles.delete(id);
      this.aliases.delete(id);
    }
    for (const [id, s] of this.sessions) if (s.accountId === accountId) this.sessions.delete(id);
    this.accounts.delete(accountId);
    return { profiles: gone.size, evidence: before - this.evidence.length };
  }

  async upsertCompletions(
    profileId: string,
    rows: Omit<LessonCompletionRecord, 'receivedAt'>[],
    receivedAt: Date,
  ): Promise<void> {
    for (const r of rows) {
      const key = `${profileId}|${r.lessonId}|${r.releaseId}`;
      const held = this.completions.get(key);
      if (!held) {
        this.completions.set(key, { ...r, profileId, receivedAt });
      } else {
        if (r.completedAt < held.completedAt) held.completedAt = r.completedAt;
        held.stepsDone = Math.max(held.stepsDone, r.stepsDone);
      }
    }
  }
  async listCompletions(profileId: string): Promise<LessonCompletionRecord[]> {
    const family = this.family(profileId);
    const best = new Map<string, LessonCompletionRecord & { profileId: string }>();
    for (const c of this.completions.values()) {
      if (!family.has(c.profileId)) continue;
      const key = `${c.lessonId}|${c.releaseId}`;
      const held = best.get(key);
      // The profile's own row wins; between merged guests the earliest completion is kept.
      const wins =
        !held ||
        (held.profileId !== profileId &&
          (c.profileId === profileId || c.completedAt < held.completedAt));
      if (wins) best.set(key, c);
    }
    return [...best.values()].map(({ profileId: _p, ...r }) => r);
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
    const family = this.family(profileId);
    return this.evidence.filter((e) => family.has(e.profileId) && e.receivedAt >= since).length;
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
          this.family(profileId).has(existing.profileId) &&
          existing.payloadHash === evidence.payloadHash;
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
    const family = this.family(profileId);
    return this.evidence
      .filter((e) => family.has(e.profileId))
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
    // Only changes that still start from the objective's latest recorded state, as in the PostgreSQL store.
    for (const r of rows) {
      const latest = this.transitions
        .filter((t) => t.profileId === profileId && t.objectiveId === r.objectiveId)
        .at(-1);
      if ((latest?.toState ?? 'not_started') === r.fromState)
        this.transitions.push({ ...r, profileId });
    }
  }
  async listTransitions(profileId: string) {
    const family = this.family(profileId);
    return this.transitions.filter((t) => family.has(t.profileId));
  }
}
