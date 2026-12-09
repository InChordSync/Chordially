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
  sequence: number;
  createdAt: string;
  withdrawnAt: string | null;
}
export interface PointerRecord {
  unitId: string;
  environment: 'staging' | 'production';
  releaseId: string | null;
  updatedAt: string;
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
  releases(subjectId: string) {
    return this.call<{ releases: ReleaseRecord[]; pointers: PointerRecord[] }>(
      `/v1/studio/subjects/${encodeURIComponent(subjectId)}/releases`,
    );
  }
}
