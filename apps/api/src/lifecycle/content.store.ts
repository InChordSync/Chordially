import type { VersionState } from './rules';

export interface ValidationResult {
  ok: boolean;
  problems: string[];
}

export interface VersionRecord {
  id: string;
  subjectId: string;
  unitId: string;
  /** The unit's own version label, e.g. 1.0.0-draft.1. */
  label: string;
  state: VersionState;
  /** SHA-256 of the canonical source. Every approval, solve and release is bound to this hash. */
  contentHash: string;
  /** The unit source document. Immutable. */
  source: unknown;
  validation: ValidationResult;
  authorId: string;
  createdAt: Date;
  submittedAt: Date | null;
  decidedBy: string | null;
  decidedAt: Date | null;
  decisionReason: string | null;
  publishedBy: string | null;
  publishedAt: Date | null;
  withdrawnBy: string | null;
  withdrawnAt: Date | null;
}
export type VersionPatch = Partial<
  Pick<
    VersionRecord,
    | 'submittedAt'
    | 'decidedBy'
    | 'decidedAt'
    | 'decisionReason'
    | 'publishedBy'
    | 'publishedAt'
    | 'withdrawnBy'
    | 'withdrawnAt'
  >
>;

export interface BlindSolveRecord {
  id: string;
  versionId: string;
  solverId: string;
  contentHash: string;
  createdAt: Date;
  total: number;
  matched: number;
  covered: number;
  required: number;
  mismatchedItemIds: string[];
}
export interface NoteRecord {
  id: string;
  versionId: string;
  authorId: string;
  /** 'ai' notes are advisory and never count toward approval. */
  source: 'human' | 'ai';
  text: string;
  createdAt: Date;
}
export interface ReleaseRecord {
  id: string;
  subjectId: string;
  unitId: string;
  versionId: string;
  contentHash: string;
  createdAt: Date;
  createdBy: string;
  withdrawnAt: Date | null;
}
export interface PointerRecord {
  subjectId: string;
  unitId: string;
  releaseId: string | null;
  updatedAt: Date;
  updatedBy: string;
}

/** Persistence port for the content lifecycle. State changes are conditional on the expected state. */
export interface ContentStore {
  createVersion(rec: VersionRecord): Promise<void>;
  getVersion(id: string): Promise<VersionRecord | undefined>;
  listVersions(subjectId: string): Promise<VersionRecord[]>;
  /** Moves a version from one state to another only if it is still in `from`. Returns false if it was not. */
  transition(
    id: string,
    from: VersionState,
    to: VersionState,
    patch: VersionPatch,
  ): Promise<boolean>;

  addBlindSolve(rec: BlindSolveRecord): Promise<void>;
  listBlindSolves(versionId: string): Promise<BlindSolveRecord[]>;
  addNote(rec: NoteRecord): Promise<void>;
  listNotes(versionId: string): Promise<NoteRecord[]>;

  createRelease(rec: ReleaseRecord): Promise<void>;
  getRelease(id: string): Promise<ReleaseRecord | undefined>;
  listReleases(subjectId: string): Promise<ReleaseRecord[]>;
  withdrawRelease(id: string, at: Date): Promise<void>;
  getPointer(subjectId: string, unitId: string): Promise<PointerRecord | undefined>;
  setPointer(rec: PointerRecord): Promise<void>;
}
