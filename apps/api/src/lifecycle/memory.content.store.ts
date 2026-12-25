import type { NewAudit } from '../platform/platform.store';
import type { VersionState } from './rules';
import { ReleaseConflict, createdReleases, unmetExpectation } from './content.store';
import type {
  BlindSolveRecord,
  ContentStore,
  Environment,
  EvidenceGuard,
  FindingPatch,
  FindingRecord,
  NoteRecord,
  ReviewOutcome,
  ReviewRecord,
  PointerRecord,
  ReleaseChange,
  ReleaseRecord,
  VersionPatch,
  VersionRecord,
} from './content.store';

export class MemoryContentStore implements ContentStore {
  private versions = new Map<string, VersionRecord>();
  private solves: BlindSolveRecord[] = [];
  private notes: NoteRecord[] = [];
  private reviews: ReviewRecord[] = [];
  private findings: FindingRecord[] = [];
  private releases = new Map<string, ReleaseRecord>();
  private pointers = new Map<string, PointerRecord>();

  /** `audit` is where entries are written; in the app it is the platform store's audit log. */
  constructor(
    private readonly audit: (entry: NewAudit) => Promise<unknown> = async () => undefined,
  ) {}

  private async audits(entries: NewAudit[]) {
    for (const e of entries) await this.audit(e);
  }

  /**
   * Runs a guard on copies of the version's evidence. Callers check and then write with no await in between, which is
   * this store's equivalent of holding the version's lock.
   */
  private guard(versionId: string, guard?: EvidenceGuard) {
    if (!guard) return;
    const version = this.versions.get(versionId);
    if (!version) throw new Error(`unknown version ${versionId}`);
    guard({
      version: { ...version },
      reviews: this.reviews.filter((r) => r.versionId === versionId).map((r) => ({ ...r })),
      findings: this.findings.filter((f) => f.versionId === versionId).map((f) => ({ ...f })),
      solves: this.solves.filter((s) => s.versionId === versionId).map((s) => ({ ...s })),
    });
  }

  async createVersion(rec: VersionRecord, audit: NewAudit) {
    this.versions.set(rec.id, { ...rec });
    await this.audit(audit);
  }
  async getVersion(id: string) {
    return this.versions.get(id);
  }
  async listVersions(subjectId: string) {
    return [...this.versions.values()]
      .filter((v) => v.subjectId === subjectId)
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  }

  async transition(
    id: string,
    from: VersionState,
    to: VersionState,
    patch: VersionPatch,
    change: Omit<ReleaseChange, 'pointers'> & { pointers?: PointerRecord[] },
    guard?: EvidenceGuard,
  ) {
    const v = this.versions.get(id);
    if (!v) return false;
    this.guard(id, guard);
    if (v.state !== from) return false;
    this.checkSequence(change);
    this.checkExpectations(change);
    this.versions.set(id, { ...v, ...patch, state: to });
    this.commit({ ...change, pointers: change.pointers ?? [] });
    await this.audits(change.audits);
    return true;
  }

  async addBlindSolve(rec: BlindSolveRecord, audit: NewAudit, maxAttempts?: number) {
    // Counted and pushed with no await between, so concurrent callers cannot both pass the check.
    if (
      maxAttempts !== undefined &&
      this.solves.filter((s) => s.versionId === rec.versionId && s.solverId === rec.solverId)
        .length >= maxAttempts
    )
      return false;
    this.solves.push({ ...rec });
    await this.audit(audit);
    return true;
  }
  async listBlindSolves(versionId: string) {
    return this.solves.filter((s) => s.versionId === versionId);
  }
  async addNote(rec: NoteRecord, audit: NewAudit) {
    this.notes.push({ ...rec });
    await this.audit(audit);
  }
  async listNotes(versionId: string) {
    return this.notes.filter((n) => n.versionId === versionId);
  }

  async startReview(rec: ReviewRecord, audit: NewAudit) {
    const existing = this.reviews.find(
      (r) => r.versionId === rec.versionId && r.reviewerId === rec.reviewerId,
    );
    if (existing) return { review: { ...existing }, created: false };
    this.reviews.push({ ...rec });
    await this.audit(audit);
    return { review: { ...rec }, created: true };
  }
  async listReviews(versionId: string) {
    return this.reviews.filter((r) => r.versionId === versionId).map((r) => ({ ...r }));
  }
  async submitReview(
    id: string,
    outcome: ReviewOutcome,
    at: Date,
    audit: NewAudit,
    guard?: EvidenceGuard,
  ) {
    const r = this.reviews.find((x) => x.id === id);
    if (r) this.guard(r.versionId, guard);
    if (!r || r.status !== 'in_progress') return false;
    r.status = 'submitted';
    r.outcome = outcome;
    r.submittedAt = at;
    await this.audit(audit);
    return true;
  }
  async addFinding(rec: FindingRecord, audit: NewAudit, guard?: EvidenceGuard) {
    this.guard(rec.versionId, guard);
    this.findings.push({ ...rec });
    await this.audit(audit);
  }
  async updateFinding(
    id: string,
    patch: FindingPatch,
    at: Date,
    audit: NewAudit,
    guard?: EvidenceGuard,
  ) {
    const f = this.findings.find((x) => x.id === id);
    if (f) this.guard(f.versionId, guard);
    const review =
      f && this.reviews.find((r) => r.versionId === f.versionId && r.reviewerId === f.reviewerId);
    if (!f || !review || review.status !== 'in_progress') return false;
    Object.assign(f, patch, { updatedAt: at });
    await this.audit(audit);
    return true;
  }
  async listFindings(versionId: string) {
    return this.findings.filter((f) => f.versionId === versionId).map((f) => ({ ...f }));
  }

  async getRelease(id: string) {
    return this.releases.get(id);
  }
  async listReleases(subjectId: string) {
    return [...this.releases.values()]
      .filter((r) => r.subjectId === subjectId)
      .sort((a, b) => a.sequence - b.sequence || a.createdAt.getTime() - b.createdAt.getTime());
  }
  async getPointer(subjectId: string, unitId: string, environment: Environment) {
    return this.pointers.get(`${subjectId}/${unitId}/${environment}`);
  }
  async listAllPointers() {
    return [...this.pointers.values()];
  }
  async listPointers(subjectId: string) {
    return [...this.pointers.values()].filter((p) => p.subjectId === subjectId);
  }

  private checkSequence(change: Pick<ReleaseChange, 'release' | 'releases'>) {
    const created = createdReleases(change);
    for (const r of created)
      if (
        [...this.releases.values(), ...created.filter((c) => c !== r)].some(
          (x) => x.subjectId === r.subjectId && x.unitId === r.unitId && x.sequence === r.sequence,
        )
      )
        throw new ReleaseConflict('release sequence already taken');
  }
  private commit(change: ReleaseChange) {
    for (const r of createdReleases(change)) this.releases.set(r.id, { ...r });
    for (const id of change.withdrawReleaseIds?.ids ?? []) {
      const r = this.releases.get(id);
      if (r) this.releases.set(id, { ...r, withdrawnAt: change.withdrawReleaseIds?.at ?? null });
    }
    for (const p of change.pointers)
      this.pointers.set(`${p.subjectId}/${p.unitId}/${p.environment}`, { ...p });
  }
  private checkExpectations(change: Pick<ReleaseChange, 'expect' | 'liveReleaseIds'>) {
    const unmet = unmetExpectation(
      change,
      (e) => this.pointers.get(`${e.subjectId}/${e.unitId}/${e.environment}`)?.releaseId ?? null,
      (id) => !this.releases.get(id) || this.releases.get(id)?.withdrawnAt != null,
    );
    if (unmet) throw unmet;
  }
  async applyReleaseChange(change: ReleaseChange) {
    this.checkSequence(change);
    this.checkExpectations(change);
    this.commit(change);
    await this.audits(change.audits);
  }
}
