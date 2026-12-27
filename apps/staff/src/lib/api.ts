import type { ProblemDetails } from '@chordially/contracts';

/** A failed API call. `title` carries the server's machine-readable reason, e.g. `mfa_required` or `forbidden`. */
export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly title: string,
    public readonly problem?: ProblemDetails,
  ) {
    super(title);
  }
  get fieldErrors(): { path: string; message: string }[] {
    return this.problem?.errors ?? [];
  }
}

export type AccessMode = 'free' | 'paid';
export interface PricedSubject {
  subjectId: string;
  name: string;
  units: { unitId: string; title: string }[];
  accessMode: AccessMode;
  priceUsdc: string | null;
  updatedAt: string | null;
  canManage: boolean;
}

export type MfaStage = 'enrol_required' | 'verify_required';
export interface LoginResponse {
  sessionToken: string;
  expiresAt: string;
  mfa: MfaStage;
}
export interface Assignment {
  role: string;
  subjectId: string;
  expiresAt: string | null;
}
export interface Me {
  id: string;
  email: string;
  mfaEnrolled: boolean;
  mfaVerified: boolean;
  /** True while an administrator has switched staff MFA off for everyone. */
  mfaWaived?: boolean;
  assignments: Assignment[];
}
export interface EnrolResponse {
  secret: string;
  otpauthUri: string;
}
export const VERSION_STATES = [
  'draft',
  'in_review',
  'approved',
  'published',
  'withdrawn',
  'rejected',
] as const;
export type VersionState = (typeof VERSION_STATES)[number];
export interface VersionSummary {
  id: string;
  subjectId: string;
  unitId: string;
  label: string;
  state: VersionState;
  contentHash: string;
  validation: { ok: boolean; problems: string[] };
  authorId: string;
  createdAt: string;
  submittedAt: string | null;
}
export type ReviewLabel = 'not_started' | 'in_progress' | 'returned' | 'complete';
export interface ReviewQueueRow {
  id: string;
  unitId: string;
  label: string;
  state: VersionState;
  submittedAt: string | null;
  validation: { ok: boolean; problems: number };
  review: ReviewLabel;
  solved: boolean;
}
export interface BlindItem {
  id: string;
  objectiveId: string;
  difficulty: string;
  responseType: 'multiple_choice' | 'numeric';
  stemHtml: string;
  choices?: { id: string; html: string }[];
}
export interface BlindView {
  versionId: string;
  contentHash: string;
  unit: {
    id: string;
    title: string;
    objectives: { id: string; title: string; titleHtml: string }[];
    lessons: {
      id: string;
      title: string;
      sections: { title: string; html: string }[];
      workedExamples: { id: string; promptHtml: string; answeredHtml: string }[];
    }[];
    misconceptions: { id: string; label: string }[];
  };
  items: BlindItem[];
}
export type LocationKind = 'unit' | 'item' | 'lesson' | 'example' | 'misconception';
export type Category = 'accuracy' | 'clarity' | 'notation' | 'pedagogy' | 'other';
export type Severity = 'blocking' | 'major' | 'minor' | 'suggestion';
export interface Finding {
  id: string;
  locationKind: LocationKind;
  locationId: string;
  category: Category;
  severity: Severity;
  text: string;
  visibility: 'author' | 'internal';
  resolved: boolean;
  /** Computed by the server: shared, blocking or major, and unresolved. The UI never works this out itself. */
  blocksApproval: boolean;
  createdAt: string;
}
export interface SolveResult {
  contentHash: string;
  total: number;
  matched: number;
  covered: number;
  required: number;
  mismatchedItemIds: string[];
  clean: boolean;
}
export interface MyReview {
  versionId: string;
  contentHash: string;
  state: VersionState;
  status: ReviewLabel;
  outcome: 'clean' | 'changes_requested' | null;
  startedAt: string | null;
  submittedAt: string | null;
  solve: SolveResult | null;
  attempts: number;
  findings: Finding[];
}
export interface Feedback {
  versionId: string;
  status: ReviewLabel;
  reviews: {
    label: string;
    outcome: 'clean' | 'changes_requested';
    submittedAt: string;
    findings: Omit<Finding, 'visibility' | 'createdAt'>[];
  }[];
}
/** Whether the caller could approve a version now, and why not. Advisory: approving re-checks everything. */
export interface ApprovalStatus {
  versionId: string;
  state: VersionState;
  eligible: boolean;
  /** Reason codes from the server's approval gate; empty when eligible. */
  reasons: string[];
  submittedReviews: number;
  cleanReviews: number;
  openBlockingFindings: number;
  reviewsInProgress: number;
}
export interface VersionDetail {
  version: VersionSummary;
  solves: { id: string; solverId: string }[];
  notes: {
    id: string;
    authorId: string;
    source: 'human' | 'ai';
    text: string;
    createdAt: string;
  }[];
}
export interface ReleaseRecord {
  id: string;
  unitId: string;
  versionId: string;
  /** SHA-256 of the approved unit source the release serves. */
  contentHash?: string;
  /** Whether production has ever served this release: only those are production rollback targets. */
  servedInProduction?: boolean;
  sequence: number;
  createdAt: string;
  createdBy?: string;
  withdrawnAt: string | null;
  /** Set on a rollback: the earlier release whose content this new release restores. */
  restoresReleaseId?: string | null;
}
export type Environment = 'staging' | 'production';
export interface PointerRecord {
  unitId: string;
  environment: Environment;
  releaseId: string | null;
  updatedAt: string;
}
/** Which environments this deployment can publish or promote to, as the server is configured. */
export type Environments = Record<Environment, boolean>;
export interface ReleasesState {
  releases: ReleaseRecord[];
  pointers: PointerRecord[];
  environments?: Environments;
}
interface LiveRelease {
  releaseId: string;
  sequence: number;
  versionId: string;
  contentHash: string;
}
/** Whether the caller could publish a version now, and why not. Advisory: publishing re-checks everything. */
export interface PublicationStatus {
  versionId: string;
  unitId: string;
  label: string;
  state: VersionState;
  contentHash: string;
  authorId: string;
  approvedAt: string | null;
  publishedAt: string | null;
  eligible: boolean;
  /** Reason codes from the server's publication gate; empty when eligible. */
  reasons: string[];
  validation: { ok: boolean };
  /** What keeps the content from being ready for learners, in the server's words. */
  readiness: string[];
  submittedReviews: number;
  cleanReviews: number;
  openBlockingFindings: number;
  releases: {
    id: string;
    sequence: number;
    withdrawnAt: string | null;
    restoresReleaseId: string | null;
  }[];
  staging: LiveRelease | null;
  production: LiveRelease | null;
  environments: Environments;
}
export type PointerCause = 'publish' | 'withdraw' | 'promote' | 'rollback';
export interface PointerMove {
  id: number;
  at: string;
  environment: Environment;
  from: string | null;
  to: string | null;
  cause: PointerCause;
  actorId: string | null;
  reason: string | null;
}

export interface ConsoleStaff {
  id: string;
  email: string;
  mfaEnrolled: boolean;
  disabled: boolean;
  assignments: (Assignment & { id: string; reason: string; createdAt: string })[];
}
export interface AuditEvent {
  id: number;
  at: string;
  actorType: 'staff' | 'system' | 'anonymous' | 'learner';
  actorId: string | null;
  action: string;
  targetType: string;
  targetId: string;
  reason: string | null;
  metadata: Record<string, unknown>;
}
export interface AuditFilter {
  actorId?: string;
  action?: string;
  subjectId?: string;
  targetType?: string;
  targetId?: string;
  from?: string;
  to?: string;
  beforeId?: number;
  limit?: number;
}
export interface Flag {
  key: string;
  enabled: boolean;
  description: string;
  updatedAt: string;
  updatedBy: string | null;
}
interface EnvStatus {
  releaseId: string | null;
  sequence: number | null;
  restoresReleaseId: string | null;
  withdrawn: boolean;
  updatedAt: string | null;
}
export interface ConsoleOverviewData {
  generatedAt: string;
  health: {
    api: 'ok';
    database: 'ok' | 'unavailable';
    store: string;
    environment: string;
    contentEnvironment: string;
    uptimeSeconds: number;
    node: string;
  };
  metrics: {
    requests: number;
    clientErrors: number;
    serverErrors: number;
    meanLatencyMs: number | null;
    under250ms: number | null;
  };
  content: {
    subjectId: string;
    unitId: string;
    staging: EnvStatus;
    production: EnvStatus;
    releases: number;
    withdrawn: number;
    rollbacks: number;
  } | null;
  staff: {
    total: number;
    disabled: number;
    withoutMfa: number;
    expiringAssignments: number;
  } | null;
  flags: { total: number; enabled: number } | null;
  events: AuditEvent[] | null;
}

export interface ApiOptions {
  getToken: () => string | undefined;
  /** Called when an authenticated request is answered 401: the session is gone and must be cleared. */
  onUnauthorized?: () => void;
  fetchFn?: typeof fetch;
  base?: string;
}

/** Thin typed client for the existing staff, Studio and Console endpoints. It adds no behaviour of its own. */
export class StaffApi {
  private readonly fetchFn: typeof fetch;
  private readonly base: string;
  constructor(private readonly opts: ApiOptions) {
    this.fetchFn = opts.fetchFn ?? ((...a) => fetch(...a));
    this.base = opts.base ?? '';
  }

  private async call<T>(path: string, init: RequestInit = {}, authed = true): Promise<T> {
    const token = this.opts.getToken();
    const res = await this.fetchFn(`${this.base}${path}`, {
      ...init,
      headers: {
        ...(init.body ? { 'content-type': 'application/json' } : {}),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
    });
    if (!res.ok) {
      let problem: ProblemDetails | undefined;
      try {
        problem = (await res.json()) as ProblemDetails;
      } catch {
        /* a non-JSON failure carries no detail */
      }
      if (res.status === 401 && authed) this.opts.onUnauthorized?.();
      throw new ApiError(res.status, problem?.title ?? `Request failed (${res.status})`, problem);
    }
    if (res.status === 204) return undefined as T;
    return (await res.json()) as T;
  }
  private post<T>(path: string, body?: unknown, authed = true) {
    return this.call<T>(
      path,
      { method: 'POST', ...(body === undefined ? {} : { body: JSON.stringify(body) }) },
      authed,
    );
  }

  login(email: string, password: string) {
    return this.post<LoginResponse>('/v1/staff/login', { email, password }, false);
  }
  /** Resumes the session the browser kept in its HttpOnly cookie. A refusal is not an expired session: nobody was in. */
  resume() {
    return this.post<LoginResponse>('/v1/staff/session/resume', undefined, false);
  }
  me() {
    return this.call<Me>('/v1/staff/me');
  }
  beginEnrolment() {
    return this.post<EnrolResponse>('/v1/staff/mfa/enrol');
  }
  confirmEnrolment(code: string) {
    return this.post<void>('/v1/staff/mfa/enrol/confirm', { code });
  }
  verifyMfa(code: string) {
    return this.post<void>('/v1/staff/mfa/verify', { code });
  }
  logout() {
    return this.post<void>('/v1/staff/logout');
  }

  versions(subjectId: string) {
    return this.call<{ versions: VersionSummary[] }>(
      `/v1/studio/subjects/${encodeURIComponent(subjectId)}/versions`,
    );
  }
  private subject(subjectId: string) {
    return `/v1/studio/subjects/${encodeURIComponent(subjectId)}`;
  }
  versionDetail(subjectId: string, id: string) {
    return this.call<VersionDetail>(
      `${this.subject(subjectId)}/versions/${encodeURIComponent(id)}`,
    );
  }
  /** The stored unit document, for authors. Reviewers never receive it: they get the key-free blind view. */
  versionSource(subjectId: string, id: string) {
    return this.call<{ source: unknown }>(
      `${this.subject(subjectId)}/versions/${encodeURIComponent(id)}/source`,
    );
  }
  /** Saving is creating: a version's source is immutable, so a change is a new draft version. */
  createVersion(subjectId: string, source: unknown, reason: string, basedOn?: string) {
    return this.post<VersionSummary>(`${this.subject(subjectId)}/versions`, {
      source,
      reason,
      ...(basedOn ? { basedOn } : {}),
    });
  }
  submitVersion(subjectId: string, id: string, reason: string) {
    return this.post<{ state: VersionState }>(
      `${this.subject(subjectId)}/versions/${encodeURIComponent(id)}/submit`,
      { reason },
    );
  }
  reviewQueue(subjectId: string) {
    return this.call<{ reviews: ReviewQueueRow[] }>(`${this.subject(subjectId)}/review-queue`);
  }
  /** The server's key-free representation of a version. There is no fallback to the source. */
  blindView(subjectId: string, id: string) {
    return this.call<BlindView>(
      `${this.subject(subjectId)}/versions/${encodeURIComponent(id)}/blind-view`,
    );
  }
  private review(subjectId: string, id: string) {
    return `${this.subject(subjectId)}/versions/${encodeURIComponent(id)}/review`;
  }
  myReview(subjectId: string, id: string) {
    return this.call<MyReview>(this.review(subjectId, id));
  }
  startReview(subjectId: string, id: string) {
    return this.post<MyReview>(this.review(subjectId, id));
  }
  /** Only the answers go to the server, with the hash of the content shown; marking is the server's. */
  solve(subjectId: string, id: string, answers: Record<string, string>, contentHash: string) {
    return this.post<SolveResult>(
      `${this.subject(subjectId)}/versions/${encodeURIComponent(id)}/blind-solves`,
      { answers, contentHash },
    );
  }
  addFinding(
    subjectId: string,
    id: string,
    f: Pick<
      Finding,
      'locationKind' | 'locationId' | 'category' | 'severity' | 'text' | 'visibility'
    >,
  ) {
    return this.post<Finding>(`${this.review(subjectId, id)}/findings`, f);
  }
  updateFinding(
    subjectId: string,
    id: string,
    findingId: string,
    change: Partial<Pick<Finding, 'category' | 'severity' | 'text' | 'visibility' | 'resolved'>>,
  ) {
    return this.post<Finding>(
      `${this.review(subjectId, id)}/findings/${encodeURIComponent(findingId)}`,
      change,
    );
  }
  submitReview(subjectId: string, id: string) {
    return this.post<MyReview>(`${this.review(subjectId, id)}/submit`);
  }
  approval(subjectId: string, id: string) {
    return this.call<ApprovalStatus>(
      `${this.subject(subjectId)}/versions/${encodeURIComponent(id)}/approval`,
    );
  }
  approve(subjectId: string, id: string, reason: string) {
    return this.post<{ id: string; state: VersionState }>(
      `${this.subject(subjectId)}/versions/${encodeURIComponent(id)}/approve`,
      { reason },
    );
  }
  /** approved -> rejected for an approval that was never published; the server checks who and why. */
  revokeApproval(subjectId: string, id: string, reason: string) {
    return this.post<{ id: string; state: VersionState }>(
      `${this.subject(subjectId)}/versions/${encodeURIComponent(id)}/revoke-approval`,
      { reason },
    );
  }
  feedback(subjectId: string, id: string) {
    return this.call<Feedback>(
      `${this.subject(subjectId)}/versions/${encodeURIComponent(id)}/feedback`,
    );
  }
  pricing() {
    return this.call<{ subjects: PricedSubject[] }>('/v1/studio/pricing');
  }
  setPricing(
    subjectId: string,
    body: { accessMode: AccessMode; priceUsdc?: string; reason: string },
  ) {
    return this.call<{ subjectId: string; accessMode: AccessMode; priceUsdc: string | null }>(
      `${this.subject(subjectId)}/pricing`,
      { method: 'PUT', body: JSON.stringify(body) },
    );
  }
  releases(subjectId: string) {
    return this.call<ReleasesState>(
      `/v1/studio/subjects/${encodeURIComponent(subjectId)}/releases`,
    );
  }
  releaseHistory(subjectId: string, unitId: string) {
    return this.call<{ unitId: string; moves: PointerMove[] }>(
      `${this.subject(subjectId)}/releases/history?unitId=${encodeURIComponent(unitId)}`,
    );
  }
  publication(subjectId: string, id: string) {
    return this.call<PublicationStatus>(
      `${this.subject(subjectId)}/versions/${encodeURIComponent(id)}/publication`,
    );
  }
  /** approved -> published: a new release on the staging pointer. The server re-runs every gate. */
  publish(subjectId: string, id: string, reason: string) {
    return this.post<{ id: string; state: VersionState; releaseId: string; sequence: number }>(
      `${this.subject(subjectId)}/versions/${encodeURIComponent(id)}/publish`,
      { reason },
    );
  }
  /** published -> withdrawn: its releases are retired and environments fall back through a new release. */
  withdraw(subjectId: string, id: string, reason: string) {
    return this.post<{ id: string; state: VersionState }>(
      `${this.subject(subjectId)}/versions/${encodeURIComponent(id)}/withdraw`,
      { reason },
    );
  }
  /** Staging release to production. `expected` is what the caller saw live in production. */
  promote(
    subjectId: string,
    unitId: string,
    releaseId: string,
    reason: string,
    expected: string | null,
  ) {
    return this.post<void>(`${this.subject(subjectId)}/promote`, {
      unitId,
      releaseId,
      reason,
      expectedProductionReleaseId: expected,
    });
  }
  /** A new release restoring earlier content in one environment. `expected` is what the caller saw live there. */
  rollback(
    subjectId: string,
    unitId: string,
    environment: Environment,
    releaseId: string,
    reason: string,
    expected: string | null,
  ) {
    return this.post<{ environment: Environment; releaseId: string; sequence: number }>(
      `${this.subject(subjectId)}/rollback`,
      { unitId, environment, releaseId, reason, expectedReleaseId: expected },
    );
  }

  // Operations Console. Every rule is enforced by the server; these only call it.
  consoleOverview() {
    return this.call<ConsoleOverviewData>('/v1/console/overview');
  }
  staff() {
    return this.call<{ staff: ConsoleStaff[] }>('/v1/console/staff');
  }
  createStaff(email: string, password: string, reason: string) {
    return this.post<{ id: string; email: string }>('/v1/console/staff', {
      email,
      password,
      reason,
    });
  }
  assignRole(staffId: string, role: string, subjectId: string, reason: string, expiresAt?: string) {
    return this.post<{ id: string }>(
      `/v1/console/staff/${encodeURIComponent(staffId)}/assignments`,
      {
        role,
        subjectId,
        reason,
        ...(expiresAt ? { expiresAt } : {}),
      },
    );
  }
  revokeAssignment(id: string, reason: string) {
    return this.post<void>(`/v1/console/assignments/${encodeURIComponent(id)}/revoke`, { reason });
  }
  disableStaff(staffId: string, reason: string) {
    return this.post<void>(`/v1/console/staff/${encodeURIComponent(staffId)}/disable`, { reason });
  }
  audit(filter: AuditFilter) {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(filter))
      if (v !== undefined && v !== '') q.set(k, String(v));
    return this.call<{ events: AuditEvent[]; nextBeforeId: number | null }>(
      `/v1/console/audit?${q.toString()}`,
    );
  }
  flags() {
    return this.call<{ flags: Flag[] }>('/v1/console/flags');
  }
  setFlag(key: string, enabled: boolean, reason: string, description?: string) {
    return this.post<Flag>(`/v1/console/flags/${encodeURIComponent(key)}`, {
      enabled,
      reason,
      ...(description ? { description } : {}),
    });
  }
}
