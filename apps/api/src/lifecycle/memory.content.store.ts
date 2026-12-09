import type { VersionState } from './rules';
import type {
  BlindSolveRecord,
  ContentStore,
  NoteRecord,
  PointerRecord,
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

  async createVersion(rec: VersionRecord) {
    this.versions.set(rec.id, { ...rec });
  }
  async getVersion(id: string) {
    return this.versions.get(id);
  }
  async listVersions(subjectId: string) {
    return [...this.versions.values()]
      .filter((v) => v.subjectId === subjectId)
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  }
  async transition(id: string, from: VersionState, to: VersionState, patch: VersionPatch) {
    const v = this.versions.get(id);
    if (!v || v.state !== from) return false;
    this.versions.set(id, { ...v, ...patch, state: to });
    return true;
  }
  async addBlindSolve(rec: BlindSolveRecord) {
    this.solves.push({ ...rec });
  }
  async listBlindSolves(versionId: string) {
    return this.solves.filter((s) => s.versionId === versionId);
  }
  async addNote(rec: NoteRecord) {
    this.notes.push({ ...rec });
  }
  async listNotes(versionId: string) {
    return this.notes.filter((n) => n.versionId === versionId);
  }

  async createRelease(rec: ReleaseRecord) {
    this.releases.set(rec.id, { ...rec });
  }
  async getRelease(id: string) {
    return this.releases.get(id);
  }
  async listReleases(subjectId: string) {
    return [...this.releases.values()]
      .filter((r) => r.subjectId === subjectId)
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  }
  async withdrawRelease(id: string, at: Date) {
    const r = this.releases.get(id);
    if (r) this.releases.set(id, { ...r, withdrawnAt: at });
  }
  async getPointer(subjectId: string, unitId: string) {
    return this.pointers.get(`${subjectId}/${unitId}`);
  }
  async setPointer(rec: PointerRecord) {
    this.pointers.set(`${rec.subjectId}/${rec.unitId}`, { ...rec });
  }
}
