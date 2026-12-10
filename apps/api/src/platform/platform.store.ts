import type { Role } from '../access/permissions';

export interface StaffRecord {
  id: string;
  email: string;
  passwordHash: string;
  totpSecretEnc: string | null;
  totpLastCounter: number | null;
  mfaEnrolledAt: Date | null;
  disabledAt: Date | null;
  failedLogins: number;
  lockedUntil: Date | null;
  createdAt: Date;
}
export interface SessionRecord {
  id: string;
  staffId: string;
  tokenHash: string;
  mfaVerified: boolean;
  createdAt: Date;
  expiresAt: Date;
  revokedAt: Date | null;
}
export interface AssignmentRecord {
  id: string;
  staffId: string;
  role: Role;
  subjectId: string;
  expiresAt: Date | null;
  grantedBy: string;
  reason: string;
  createdAt: Date;
  revokedAt: Date | null;
}
export type ActorType = 'staff' | 'system' | 'anonymous' | 'learner';
export interface AuditRecord {
  id: number;
  at: Date;
  actorType: ActorType;
  actorId: string | null;
  action: string;
  targetType: string;
  targetId: string;
  /** Mandatory for every admin action. */
  reason: string | null;
  metadata: Record<string, unknown>;
}
export type NewAudit = Omit<AuditRecord, 'id'>;
export interface AuditQuery {
  actorId?: string;
  action?: string;
  targetType?: string;
  targetId?: string;
  /** Events about one subject: those whose metadata names it. */
  subjectId?: string;
  from?: Date;
  to?: Date;
  beforeId?: number;
  limit: number;
}
export interface FlagRecord {
  key: string;
  enabled: boolean;
  description: string;
  updatedAt: Date;
  updatedBy: string | null;
}

/** Persistence port for identity, access, audit and flags. The audit log is append-only. */
export interface PlatformStore {
  createStaff(rec: StaffRecord): Promise<void>;
  findStaffByEmail(email: string): Promise<StaffRecord | undefined>;
  findStaff(id: string): Promise<StaffRecord | undefined>;
  updateStaff(
    id: string,
    patch: Partial<Omit<StaffRecord, 'id' | 'email' | 'createdAt'>>,
  ): Promise<void>;
  listStaff(): Promise<StaffRecord[]>;

  createSession(rec: SessionRecord): Promise<void>;
  findSessionByTokenHash(hash: string): Promise<SessionRecord | undefined>;
  updateSession(
    id: string,
    patch: Partial<Pick<SessionRecord, 'mfaVerified' | 'revokedAt'>>,
  ): Promise<void>;
  revokeSessionsFor(staffId: string, at: Date): Promise<void>;

  addAssignment(rec: AssignmentRecord): Promise<void>;
  revokeAssignment(id: string, at: Date): Promise<boolean>;
  listAssignments(staffId?: string): Promise<AssignmentRecord[]>;

  appendAudit(rec: NewAudit): Promise<number>;
  searchAudit(q: AuditQuery): Promise<AuditRecord[]>;

  upsertFlag(rec: FlagRecord): Promise<void>;
  getFlag(key: string): Promise<FlagRecord | undefined>;
  listFlags(): Promise<FlagRecord[]>;

  /**
   * Runs `work` against a store whose writes commit together or not at all. An administrative change and its audit
   * entry are written through it, so a failure between them can never leave a change without its audit record.
   */
  transact<T>(work: (tx: PlatformStore) => Promise<T>): Promise<T>;
}
