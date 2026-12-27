import type { VersionState } from './rules';
import type { NewAudit } from '../platform/platform.store';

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
export type ReviewStatus = 'in_progress' | 'submitted';
export type ReviewOutcome = 'clean' | 'changes_requested';
/** One reviewer's review of one version. There is at most one per reviewer and version. */
export interface ReviewRecord {
  id: string;
  versionId: string;
  reviewerId: string;
  contentHash: string;
  status: ReviewStatus;
  outcome: ReviewOutcome | null;
  startedAt: Date;
  submittedAt: Date | null;
}
export const LOCATION_KINDS = ['unit', 'item', 'lesson', 'example', 'misconception'] as const;
export const CATEGORIES = ['accuracy', 'clarity', 'notation', 'pedagogy', 'other'] as const;
export const SEVERITIES = ['blocking', 'major', 'minor', 'suggestion'] as const;
export type LocationKind = (typeof LOCATION_KINDS)[number];
export type FindingCategory = (typeof CATEGORIES)[number];
export type FindingSeverity = (typeof SEVERITIES)[number];
/** `internal` findings are the reviewer's private notes; `author` findings reach the author once the review is submitted. */
export type FindingVisibility = 'author' | 'internal';
export interface FindingRecord {
  id: string;
  versionId: string;
  reviewerId: string;
  locationKind: LocationKind;
  locationId: string;
  category: FindingCategory;
  severity: FindingSeverity;
  text: string;
  visibility: FindingVisibility;
  resolved: boolean;
  createdAt: Date;
  updatedAt: Date;
}
export type FindingPatch = Partial<
  Pick<FindingRecord, 'category' | 'severity' | 'text' | 'visibility' | 'resolved'>
>;
/**
 * Everything the lifecycle decides approval and publication on, read together. With a guard, a store reads it inside
 * the write's transaction while holding the version's lock, so review submission, finding changes and lifecycle
 * transitions of one version are serialised: no check can pass on evidence that changes before the write commits.
 */
export interface VersionEvidence {
  version: VersionRecord;
  reviews: ReviewRecord[];
  findings: FindingRecord[];
  solves: BlindSolveRecord[];
}
/** Runs inside the write, on locked evidence. It refuses by throwing; nothing is written then. */
export type EvidenceGuard = (e: VersionEvidence) => void;

export type Environment = 'staging' | 'production';
export const ENVIRONMENTS: readonly Environment[] = ['staging', 'production'];

export interface ReleaseRecord {
  id: string;
  subjectId: string;
  unitId: string;
  versionId: string;
  contentHash: string;
  /** Strictly increasing per unit. A rollback is a new, higher-numbered release that restores earlier content. */
  sequence: number;
  restoresReleaseId: string | null;
  createdAt: Date;
  createdBy: string;
  withdrawnAt: Date | null;
}
export interface PointerRecord {
  subjectId: string;
  unitId: string;
  environment: Environment;
  releaseId: string | null;
  updatedAt: Date;
  updatedBy: string;
}

/** A pointer as the caller last saw it: the change commits only if it still points there. */
export interface PointerExpectation {
  subjectId: string;
  unitId: string;
  environment: Environment;
  releaseId: string | null;
}

/** One atomic change to releases and pointers, with the audit entries that describe it. */
export interface ReleaseChange {
  release?: ReleaseRecord;
  /** Further new releases in the same change, e.g. one fallback per environment when a withdrawal affects both. */
  releases?: ReleaseRecord[];
  withdrawReleaseIds?: { ids: string[]; at: Date };
  pointers: PointerRecord[];
  audits: NewAudit[];
  /**
   * Checked inside the transaction, after every other change to the unit's releases has committed or queued behind
   * it: a pointer that moved since it was read, or a release that was withdrawn, refuses the whole change.
   */
  expect?: PointerExpectation[];
  liveReleaseIds?: string[];
}

/**
 * Persistence port for the content lifecycle. Every mutation takes the audit entries that describe it and commits them
 * in the same transaction, so a content change can never exist without its audit record, or the reverse.
 */
export interface ContentStore {
  createVersion(rec: VersionRecord, audit: NewAudit): Promise<void>;
  getVersion(id: string): Promise<VersionRecord | undefined>;
  listVersions(subjectId: string): Promise<VersionRecord[]>;
  /** Every pointer of every subject: which subjects have releases at all. */
  listAllPointers(): Promise<PointerRecord[]>;
  /**
   * Moves a version from `from` to `to` only if it is still in `from`, and applies the release change and audits with
   * it. Returns false, changing nothing, if the version was not in `from`. With a guard, the guard runs first on the
   * version's evidence under its lock, and a guard that throws leaves everything unchanged.
   */
  transition(
    id: string,
    from: VersionState,
    to: VersionState,
    patch: VersionPatch,
    change: Omit<ReleaseChange, 'pointers'> & { pointers?: PointerRecord[] },
    guard?: EvidenceGuard,
  ): Promise<boolean>;

  /**
   * Records a solve. With `maxAttempts`, it is recorded only if this solver has fewer than that many solves of the
   * version, counted and written as one atomic step; false means the limit was already reached and nothing changed.
   */
  addBlindSolve(rec: BlindSolveRecord, audit: NewAudit, maxAttempts?: number): Promise<boolean>;
  listBlindSolves(versionId: string): Promise<BlindSolveRecord[]>;
  addNote(rec: NoteRecord, audit: NewAudit): Promise<void>;
  listNotes(versionId: string): Promise<NoteRecord[]>;

  /** Creates the review unless this reviewer already has one for the version; returns the review that stands. */
  startReview(
    rec: ReviewRecord,
    audit: NewAudit,
  ): Promise<{ review: ReviewRecord; created: boolean }>;
  listReviews(versionId: string): Promise<ReviewRecord[]>;
  /**
   * Submits an in-progress review. Returns false, changing nothing, if it was not in progress. A guard runs first, on
   * the version's evidence under its lock, and refuses by throwing.
   */
  submitReview(
    id: string,
    outcome: ReviewOutcome,
    at: Date,
    audit: NewAudit,
    guard?: EvidenceGuard,
  ): Promise<boolean>;
  /** Adds a finding. A guard runs first, on the version's evidence under its lock, and refuses by throwing. */
  addFinding(rec: FindingRecord, audit: NewAudit, guard?: EvidenceGuard): Promise<void>;
  /**
   * Edits a finding only while its writer's review is still in progress; false if that no longer holds. A guard runs
   * first, on the version's evidence under its lock, and refuses by throwing.
   */
  updateFinding(
    id: string,
    patch: FindingPatch,
    at: Date,
    audit: NewAudit,
    guard?: EvidenceGuard,
  ): Promise<boolean>;
  listFindings(versionId: string): Promise<FindingRecord[]>;

  getRelease(id: string): Promise<ReleaseRecord | undefined>;
  listReleases(subjectId: string): Promise<ReleaseRecord[]>;
  getPointer(
    subjectId: string,
    unitId: string,
    environment: Environment,
  ): Promise<PointerRecord | undefined>;
  listPointers(subjectId: string): Promise<PointerRecord[]>;
  /** Promotion, rollback and fall-back. Throws ReleaseConflict if the release sequence was taken concurrently. */
  applyReleaseChange(change: ReleaseChange): Promise<void>;
}

export class ReleaseConflict extends Error {}
/** Every release a change creates. */
export function createdReleases(
  change: Pick<ReleaseChange, 'release' | 'releases'>,
): ReleaseRecord[] {
  return [...(change.release ? [change.release] : []), ...(change.releases ?? [])];
}
/** A pointer moved, or a release it would point at was withdrawn, after the caller read it. Nothing was changed. */
export class PointerMoved extends Error {
  constructor(public readonly code: 'pointer_moved' | 'release_withdrawn') {
    super(code);
  }
}

/** The checks of a change's expectations, shared by both stores. */
export function unmetExpectation(
  change: Pick<ReleaseChange, 'expect' | 'liveReleaseIds'>,
  pointerOf: (e: PointerExpectation) => string | null,
  withdrawn: (releaseId: string) => boolean,
): PointerMoved | undefined {
  for (const e of change.expect ?? [])
    if (pointerOf(e) !== e.releaseId) return new PointerMoved('pointer_moved');
  for (const id of change.liveReleaseIds ?? [])
    if (withdrawn(id)) return new PointerMoved('release_withdrawn');
  return undefined;
}
