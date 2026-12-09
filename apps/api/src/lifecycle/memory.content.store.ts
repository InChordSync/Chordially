import type { NewAudit } from '../platform/platform.store';
import type { VersionState } from './rules';
import { ReleaseConflict } from './content.store';
import type {
  BlindSolveRecord,
  ContentStore,
  Environment,
  NoteRecord,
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
  private releases = new Map<string, ReleaseRecord>();
  private pointers = new Map<string, PointerRecord>();

  /** `audit` is where entries are written; in the app it is the platform store's audit log. */
  constructor(
    private readonly audit: (entry: NewAudit) => Promise<unknown> = async () => undefined,
  ) {}

  private async audits(entries: NewAudit[]) {
    for (const e of entries) await this.audit(e);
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
  ) {
    const v = this.versions.get(id);
    if (!v || v.state !== from) return false;
    this.checkSequence(change.release);
    this.versions.set(id, { ...v, ...patch, state: to });
    this.commit({ ...change, pointers: change.pointers ?? [] });
    await this.audits(change.audits);
    return true;
  }

  async addBlindSolve(rec: BlindSolveRecord, audit: NewAudit) {
    this.solves.push({ ...rec });
    await this.audit(audit);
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
  async listPointers(subjectId: string) {
    return [...this.pointers.values()].filter((p) => p.subjectId === subjectId);
  }

  private checkSequence(r?: ReleaseRecord) {
    if (
      r &&
      [...this.releases.values()].some(
        (x) => x.subjectId === r.subjectId && x.unitId === r.unitId && x.sequence === r.sequence,
      )
    )
      throw new ReleaseConflict('release sequence already taken');
  }
  private commit(change: ReleaseChange) {
    if (change.release) this.releases.set(change.release.id, { ...change.release });
    for (const id of change.withdrawReleaseIds?.ids ?? []) {
      const r = this.releases.get(id);
      if (r) this.releases.set(id, { ...r, withdrawnAt: change.withdrawReleaseIds?.at ?? null });
    }
    for (const p of change.pointers)
      this.pointers.set(`${p.subjectId}/${p.unitId}/${p.environment}`, { ...p });
  }
  async applyReleaseChange(change: ReleaseChange) {
    this.checkSequence(change.release);
    this.commit(change);
    await this.audits(change.audits);
  }
}
