import type {
  AssignmentRecord,
  AuditQuery,
  AuditRecord,
  FlagRecord,
  NewAudit,
  PlatformStore,
  SessionRecord,
  StaffRecord,
} from './platform.store';

export class MemoryPlatformStore implements PlatformStore {
  private staff = new Map<string, StaffRecord>();
  private sessions = new Map<string, SessionRecord>();
  private assignments: AssignmentRecord[] = [];
  private audit: AuditRecord[] = [];
  private flags = new Map<string, FlagRecord>();
  private inTransaction = false;

  /** All or nothing: on failure every collection is put back as it was. Calls are serialised by the event loop. */
  async transact<T>(work: (tx: PlatformStore) => Promise<T>): Promise<T> {
    if (this.inTransaction) return work(this);
    const saved = structuredClone({
      staff: this.staff,
      sessions: this.sessions,
      assignments: this.assignments,
      audit: this.audit,
      flags: this.flags,
    });
    this.inTransaction = true;
    try {
      return await work(this);
    } catch (e) {
      Object.assign(this, saved);
      throw e;
    } finally {
      this.inTransaction = false;
    }
  }

  async createStaff(rec: StaffRecord) {
    if ([...this.staff.values()].some((s) => s.email === rec.email))
      throw new Error('duplicate_email');
    this.staff.set(rec.id, { ...rec });
  }
  async findStaffByEmail(email: string) {
    return [...this.staff.values()].find((s) => s.email === email);
  }
  async findStaff(id: string) {
    return this.staff.get(id);
  }
  async updateStaff(id: string, patch: Partial<StaffRecord>) {
    const cur = this.staff.get(id);
    if (cur) this.staff.set(id, { ...cur, ...patch });
  }
  async listStaff() {
    return [...this.staff.values()].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  }

  async createSession(rec: SessionRecord) {
    this.sessions.set(rec.id, { ...rec });
  }
  async findSessionByTokenHash(hash: string) {
    return [...this.sessions.values()].find((s) => s.tokenHash === hash);
  }
  async updateSession(id: string, patch: Partial<SessionRecord>) {
    const cur = this.sessions.get(id);
    if (cur) this.sessions.set(id, { ...cur, ...patch });
  }
  async revokeSessionsFor(staffId: string, at: Date) {
    for (const s of this.sessions.values())
      if (s.staffId === staffId && !s.revokedAt) s.revokedAt = at;
  }

  async addAssignment(rec: AssignmentRecord) {
    this.assignments.push({ ...rec });
  }
  async revokeAssignment(id: string, at: Date) {
    const a = this.assignments.find((x) => x.id === id && !x.revokedAt);
    if (!a) return false;
    a.revokedAt = at;
    return true;
  }
  async listAssignments(staffId?: string) {
    return this.assignments.filter((a) => !staffId || a.staffId === staffId).map((a) => ({ ...a }));
  }

  async appendAudit(rec: NewAudit) {
    const id = this.audit.length + 1;
    this.audit.push({ ...rec, id });
    return id;
  }
  async searchAudit(q: AuditQuery) {
    return this.audit
      .filter(
        (e) =>
          (!q.actorId || e.actorId === q.actorId) &&
          (!q.action || e.action === q.action) &&
          (!q.targetType || e.targetType === q.targetType) &&
          (!q.targetId || e.targetId === q.targetId) &&
          (!q.subjectId || e.metadata['subjectId'] === q.subjectId) &&
          (!q.from || e.at >= q.from) &&
          (!q.to || e.at <= q.to) &&
          (!q.beforeId || e.id < q.beforeId),
      )
      .sort((a, b) => b.id - a.id)
      .slice(0, q.limit);
  }

  async upsertFlag(rec: FlagRecord) {
    this.flags.set(rec.key, { ...rec });
  }
  async getFlag(key: string) {
    return this.flags.get(key);
  }
  async listFlags() {
    return [...this.flags.values()].sort((a, b) => a.key.localeCompare(b.key));
  }
}
