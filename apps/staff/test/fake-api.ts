import type { Assignment, Me, VersionSummary } from '../src/lib/api';

export interface FakeUser {
  email: string;
  password: string;
  roles: Assignment[];
  mfaEnrolled?: boolean;
}
export const GOOD_CODE = '123456';
/** A code the fake treats as the attempt that tripped the lockout. */
export const LOCK_CODE = '999999';
export const role = (
  r: string,
  subjectId = 'mathematics',
  expiresAt: string | null = null,
): Assignment => ({
  role: r,
  subjectId,
  expiresAt,
});

interface Session {
  user: FakeUser;
  mfaVerified: boolean;
  enrolling: boolean;
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const problem = (status: number, title: string) =>
  json(status, { type: 'about:blank', title, status });

export const VERSION: VersionSummary = {
  id: 'v1',
  subjectId: 'mathematics',
  unitId: 'mathematics.quadratic-equations',
  label: '1.0.0',
  state: 'published',
  contentHash: 'abc',
  validation: { ok: true, problems: [] },
  authorId: 'a',
  createdAt: '2026-12-03T10:00:00.000Z',
  submittedAt: null,
};

/** An in-memory stand-in for the staff, Studio and Console endpoints, shaped exactly like the real API's responses. */
export function createFakeApi(
  users: FakeUser[],
  opts: { versions?: VersionSummary[]; studioFails?: boolean } = {},
) {
  const sessions = new Map<string, Session>();
  const calls: string[] = [];
  let n = 0;

  const fetchFn = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input);
    const method = init.method ?? 'GET';
    calls.push(`${method} ${url}`);
    const body = init.body ? (JSON.parse(String(init.body)) as Record<string, string>) : {};
    const auth = (init.headers as Record<string, string> | undefined)?.['authorization'];
    const session = auth ? sessions.get(auth.replace('Bearer ', '')) : undefined;

    if (url === '/v1/staff/login') {
      const user = users.find((u) => u.email === body['email'] && u.password === body['password']);
      if (!user) return problem(401, 'Invalid credentials');
      const token = `tok-${++n}`;
      sessions.set(token, { user, mfaVerified: false, enrolling: false });
      return json(200, {
        sessionToken: token,
        expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
        mfa: user.mfaEnrolled ? 'verify_required' : 'enrol_required',
      });
    }
    if (!session) return problem(401, 'Invalid or expired session');
    const { user } = session;

    if (url === '/v1/staff/me') {
      const me: Me = {
        id: 'u1',
        email: user.email,
        mfaEnrolled: !!user.mfaEnrolled,
        mfaVerified: session.mfaVerified,
        assignments: user.roles,
      };
      return json(200, me);
    }
    if (url === '/v1/staff/mfa/enrol') {
      session.enrolling = true;
      return json(200, { secret: 'JBSWY3DPEHPK3PXP', otpauthUri: 'otpauth://totp/x' });
    }
    if (url === '/v1/staff/mfa/enrol/confirm' || url === '/v1/staff/mfa/verify') {
      if (body['code'] === LOCK_CODE) return problem(403, 'locked');
      if (body['code'] !== GOOD_CODE) return problem(403, 'invalid_code');
      session.mfaVerified = true;
      user.mfaEnrolled = true;
      return new Response(null, { status: 204 });
    }
    if (url === '/v1/staff/logout') {
      for (const [k, v] of sessions) if (v === session) sessions.delete(k);
      return new Response(null, { status: 204 });
    }
    if (!session.mfaVerified) return problem(403, 'mfa_required');
    if (url.startsWith('/v1/studio/')) {
      if (opts.studioFails) return problem(500, 'Internal server error');
      if (url.endsWith('/versions')) return json(200, { versions: opts.versions ?? [VERSION] });
      if (url.endsWith('/releases'))
        return json(200, {
          releases: [
            {
              id: 'r1',
              unitId: VERSION.unitId,
              versionId: 'v1',
              sequence: 4,
              createdAt: '2026-12-03T10:00:00.000Z',
              withdrawnAt: null,
            },
          ],
          pointers: [
            {
              unitId: VERSION.unitId,
              environment: 'production',
              releaseId: 'r1',
              updatedAt: '2026-12-03T10:00:00.000Z',
            },
            {
              unitId: VERSION.unitId,
              environment: 'staging',
              releaseId: null,
              updatedAt: '2026-12-03T10:00:00.000Z',
            },
          ],
        });
    }
    return problem(404, 'Not found');
  }) as typeof fetch;

  return {
    fetchFn,
    calls,
    /** Simulates the server revoking every live session (expiry, lockout, admin action). */
    revokeAll: () => sessions.clear(),
  };
}
