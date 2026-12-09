import type {
  CreateProfileResponse,
  IngestRequest,
  IngestResponse,
  ItemKey,
  ProgressResponse,
} from '@chordially/contracts';

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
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

  private async call<T>(path: string, init: RequestInit = {}): Promise<T> {
    const token = this.getToken();
    const res = await this.fetchFn(`${this.base}${path}`, {
      ...init,
      headers: {
        'content-type': 'application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
    });
    if (!res.ok) throw new ApiError(res.status, `Request failed (${res.status})`);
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
  keys() {
    return this.call<KeysResponse>('/v1/pack/keys');
  }
}
