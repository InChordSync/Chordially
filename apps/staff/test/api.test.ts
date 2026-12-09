import { describe, expect, it, vi } from 'vitest';
import { ApiError, StaffApi } from '../src/lib/api';

const respond = (status: number, body?: unknown) =>
  vi.fn(async () =>
    status === 204
      ? new Response(null, { status })
      : new Response(JSON.stringify(body ?? {}), { status }),
  );

describe('StaffApi', () => {
  it('sends the bearer token and JSON bodies to the existing endpoints', async () => {
    const fetchFn = respond(200, { id: 'u' });
    const api = new StaffApi({
      getToken: () => 'abc',
      fetchFn: fetchFn as unknown as typeof fetch,
    });
    await api.me();
    await api.verifyMfa('123456').catch(() => undefined);
    const [path, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(path).toBe('/v1/staff/me');
    expect((init.headers as Record<string, string>)['authorization']).toBe('Bearer abc');
    const verify = fetchFn.mock.calls[1] as unknown as [string, RequestInit];
    expect(verify[0]).toBe('/v1/staff/mfa/verify');
    expect(verify[1].body).toBe('{"code":"123456"}');
  });
  it('turns problem+json into an ApiError carrying the server reason', async () => {
    const api = new StaffApi({
      getToken: () => 't',
      fetchFn: respond(403, {
        type: 'x',
        title: 'invalid_code',
        status: 403,
      }) as unknown as typeof fetch,
    });
    await expect(api.verifyMfa('000000')).rejects.toMatchObject({
      status: 403,
      title: 'invalid_code',
    });
  });
  it('reports a 401 on an authenticated call, but not a failed login', async () => {
    const onUnauthorized = vi.fn();
    const api = new StaffApi({
      getToken: () => 't',
      onUnauthorized,
      fetchFn: respond(401, {
        type: 'x',
        title: 'Invalid credentials',
        status: 401,
      }) as unknown as typeof fetch,
    });
    await expect(api.login('a@b.c', 'x')).rejects.toBeInstanceOf(ApiError);
    expect(onUnauthorized).not.toHaveBeenCalled();
    await expect(api.me()).rejects.toBeInstanceOf(ApiError);
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
  });
  it('handles 204 and non-JSON failures', async () => {
    const api = new StaffApi({
      getToken: () => 't',
      fetchFn: respond(204) as unknown as typeof fetch,
    });
    await expect(api.logout()).resolves.toBeUndefined();
    const broken = new StaffApi({
      getToken: () => 't',
      fetchFn: vi.fn(
        async () => new Response('<html>', { status: 502 }),
      ) as unknown as typeof fetch,
    });
    await expect(broken.me()).rejects.toMatchObject({ status: 502 });
  });
  it('encodes the subject id in Studio paths', async () => {
    const fetchFn = respond(200, { versions: [] });
    await new StaffApi({
      getToken: () => 't',
      fetchFn: fetchFn as unknown as typeof fetch,
    }).versions('a/b');
    expect((fetchFn.mock.calls[0] as unknown as [string])[0]).toBe(
      '/v1/studio/subjects/a%2Fb/versions',
    );
  });
});
