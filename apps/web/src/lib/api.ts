import type {
  AuthResponse,
  CreateProfileResponse,
  LessonCompletionsResponse,
  MergeResponse,
  IngestRequest,
  IngestResponse,
  ItemKey,
  ProgressResponse,
} from '@chordially/contracts';

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    /** The server's problem title, e.g. "Invalid credentials". Safe to show; it never carries internals. */
    public readonly title?: string,
  ) {
    super(message);
  }
}

export interface SessionInfo {
  id: string;
  label: string | null;
  createdAt: string;
  lastUsedAt: string;
  current: boolean;
}
export interface DeviceInfo {
  id: string;
  createdAt: string;
  revokedAt: string | null;
}

export interface KeysResponse {
  packVersion: string;
  contentHash: string;
  keys: ItemKey[];
}

export class ApiClient {
  constructor(
    private readonly getToken: () => string | undefined,
    private readonly fetchFn: typeof fetch = (...args) => fetch(...args),
    private readonly base = '',
  ) {}

  private async call<T>(path: string, init: RequestInit = {}, bearer = true): Promise<T> {
    const token = bearer ? this.getToken() : undefined;
    const res = await this.fetchFn(`${this.base}${path}`, {
      ...init,
      // Only the auth endpoints use the HttpOnly refresh cookie, so only they send credentials.
      ...(path.startsWith('/v1/auth/') ? { credentials: 'include' as const } : {}),
      headers: {
        'content-type': 'application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
    });
    if (!res.ok) {
      const problem = (await res.json().catch(() => ({}))) as { title?: unknown };
      throw new ApiError(
        res.status,
        `Request failed (${res.status})`,
        typeof problem.title === 'string' ? problem.title : undefined,
      );
    }
    if (res.status === 204) return undefined as T;
    return (await res.json()) as T;
  }

  createProfile(deviceId: string) {
    return this.call<CreateProfileResponse>('/v1/profiles', {
      method: 'POST',
      body: JSON.stringify({ deviceId }),
    });
  }
  ingest(request: IngestRequest) {
    return this.call<IngestResponse>('/v1/evidence', {
      method: 'POST',
      body: JSON.stringify(request),
    });
  }
  progress() {
    return this.call<ProgressResponse>('/v1/progress');
  }
  /** The answer keys of a unit's live release. Without a unit, the deployment's own unit. */
  keys(unit?: { subjectId: string; unitId: string }) {
    const query = unit
      ? `?subjectId=${encodeURIComponent(unit.subjectId)}&unitId=${encodeURIComponent(unit.unitId)}`
      : '';
    return this.call<KeysResponse>(`/v1/pack/keys${query}`);
  }

  // ---- guest device credential ------------------------------------------------------------------------------------
  renewDevice(proof: { deviceId: string; deviceSecret?: string; token?: string }) {
    return this.call<CreateProfileResponse>(
      '/v1/devices/renew',
      { method: 'POST', body: JSON.stringify(proof) },
      false,
    );
  }
  registerDevice(deviceId: string, replacesDeviceId?: string) {
    return this.call<void>('/v1/devices', {
      method: 'POST',
      body: JSON.stringify({ deviceId, ...(replacesDeviceId ? { replacesDeviceId } : {}) }),
    });
  }

  // ---- accounts -----------------------------------------------------------------------------------------------------
  register(email: string, password: string, guestToken?: string) {
    return this.call<AuthResponse>(
      '/v1/auth/register',
      {
        method: 'POST',
        body: JSON.stringify({ email, password, ...(guestToken ? { guestToken } : {}) }),
      },
      false,
    );
  }
  login(email: string, password: string) {
    return this.call<AuthResponse>(
      '/v1/auth/login',
      { method: 'POST', body: JSON.stringify({ email, password }) },
      false,
    );
  }
  /** Renews the access token from the HttpOnly cookie; the cookie itself is never readable here. */
  refreshSession() {
    return this.call<AuthResponse>('/v1/auth/refresh', { method: 'POST' }, false);
  }
  logout() {
    return this.call<void>('/v1/auth/logout', { method: 'POST' }, false);
  }
  mergeGuest(guestToken: string) {
    return this.call<MergeResponse>('/v1/auth/merge-device', {
      method: 'POST',
      body: JSON.stringify({ guestToken }),
    });
  }
  sessions() {
    return this.call<{ sessions: SessionInfo[] }>('/v1/me/sessions');
  }
  revokeSession(id: string) {
    return this.call<void>(`/v1/me/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }
  revokeOtherSessions() {
    return this.call<{ revoked: number }>('/v1/me/sessions', { method: 'DELETE' });
  }
  devices() {
    return this.call<{ devices: DeviceInfo[] }>('/v1/me/devices');
  }
  revokeDevice(id: string) {
    return this.call<void>(`/v1/me/devices/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }
  exportData(password: string) {
    return this.call<Record<string, unknown>>('/v1/me/export', {
      method: 'POST',
      body: JSON.stringify({ password }),
    });
  }
  deleteAccount(password: string) {
    return this.call<{ deleted: boolean }>('/v1/me', {
      method: 'DELETE',
      body: JSON.stringify({ password }),
    });
  }

  // ---- lesson activity ----------------------------------------------------------------------------------------------
  completions() {
    return this.call<LessonCompletionsResponse>('/v1/lessons/completions');
  }
  putCompletions(
    completions: {
      lessonId: string;
      releaseId?: string;
      completedAt: string;
      stepsDone?: number;
    }[],
  ) {
    return this.call<LessonCompletionsResponse>('/v1/lessons/completions', {
      method: 'PUT',
      body: JSON.stringify({ completions }),
    });
  }
}
