import type { Assignment, Me, VersionSummary } from '../src/lib/api';
import type { UnitSource } from '../src/lib/unit';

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

/** A small but complete unit: one objective, a multiple-choice and a numeric question, a lesson, an example. */
export const UNIT: UnitSource = {
  unit: {
    id: 'mathematics.quadratic-equations',
    subject: { id: 'mathematics', name: 'Mathematics' },
    title: 'Quadratic equations',
    locale: 'en',
    status: 'draft',
    statusNote: '',
    packVersion: '1.0.0',
    objectives: [{ id: 'QE1', title: 'Recognise quadratics', evidenceTier: 'A', extension: false }],
    examSets: [],
  },
  items: [
    {
      id: 'Q1.1',
      objectiveId: 'QE1',
      prerequisites: [],
      difficulty: 'easy',
      kind: 'conceptual',
      bank: 'main',
      stem: 'Which is quadratic?',
      solution: 'Only B has $x^2$.',
      followUp: null,
      status: 'draft',
      responseType: 'multiple_choice',
      choices: [
        { id: 'a', text: '$3x - 7 = 0$', correct: false, why: 'Linear.', misconceptionId: 'M1' },
        { id: 'b', text: '$x^2 - 4x = 0$', correct: true, why: null, misconceptionId: null },
      ],
    },
    {
      id: 'Q1.2',
      objectiveId: 'QE1',
      prerequisites: [],
      difficulty: 'easy',
      kind: 'procedural',
      bank: 'main',
      stem: 'Solve $x - 3 = 0$.',
      solution: null,
      followUp: null,
      status: 'draft',
      responseType: 'numeric',
      accepted: [{ value: 3, tolerance: 0 }],
      commonWrong: [{ value: -3, tolerance: 0, misconceptionId: 'M1' }],
    },
  ],
  lessons: [
    {
      id: 'L1',
      objectiveId: 'QE1',
      title: 'What is a quadratic?',
      sections: [{ title: 'Idea', body: 'The highest power is $2$.' }],
      workedExampleIds: ['E1'],
      checkItemIds: ['Q1.1'],
      watchOutFor: ['Linear is not quadratic'],
    },
  ],
  workedExamples: [
    {
      id: 'E1',
      objectiveId: 'QE1',
      faded: false,
      prompt: 'Solve $x^2=4$.',
      answered: '$x=\\pm 2$',
    },
  ],
  misconceptions: [{ id: 'M1', label: 'Any power counts as quadratic' }],
};

/** What the fake server's validation says about a source: the same wording the real service uses. */
export function fakeValidate(source: UnitSource): string[] {
  const out: string[] = [];
  for (const i of source.items)
    if (i.responseType === 'multiple_choice') {
      const n = i.choices.filter((c) => c.correct).length;
      if (n !== 1) out.push(`${i.id}: needs exactly one correct choice, has ${n}`);
    }
  return out;
}

/** An in-memory stand-in for the staff, Studio and Console endpoints, shaped exactly like the real API's responses. */
export function createFakeApi(
  users: FakeUser[],
  opts: {
    versions?: VersionSummary[];
    sources?: Record<string, UnitSource>;
    studioFails?: boolean;
    /** Make a write fail with this status and title, to test error handling. */
    failWrites?: { status: number; title: string };
    /** Delay version reads, to test loading states. */
    latencyMs?: number;
  } = {},
) {
  const versions = new Map((opts.versions ?? [VERSION]).map((v) => [v.id, { ...v }]));
  const sources = new Map<string, UnitSource>(
    [...versions.keys()].map((id) => [id, opts.sources?.[id] ?? UNIT]),
  );
  const canEdit = (user: FakeUser) =>
    user.roles.some(
      (r) => ['author', 'editor', 'platform_admin'].includes(r.role) && r.role !== 'platform_admin',
    );

  const sessions = new Map<string, Session>();
  const calls: string[] = [];
  /** Bodies of accepted create-version requests. */
  const posted: unknown[] = [];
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
      const m = url.match(
        /^\/v1\/studio\/subjects\/([^/]+)\/versions(?:\/([^/]+?)(?:\/(source|submit))?)?$/,
      );
      if (m && m[1] !== 'mathematics') return problem(403, 'forbidden');
      if (m && !m[2] && method === 'GET') return json(200, { versions: [...versions.values()] });
      if (m && !m[2] && method === 'POST') {
        if (!canEdit(user)) return problem(403, 'forbidden');
        if (opts.failWrites) return problem(opts.failWrites.status, opts.failWrites.title);
        const src = (body as { source?: UnitSource }).source as UnitSource;
        if (!src || typeof src !== 'object' || !('unit' in src))
          return json(400, {
            type: 'about:blank#validation',
            title: 'Request validation failed',
            status: 400,
            errors: [{ path: 'unit', message: 'Required' }],
          });
        const bad =
          src.items?.findIndex(
            (i) => !['easy', 'intermediate', 'challenging'].includes(i.difficulty),
          ) ?? -1;
        if (bad >= 0)
          return json(400, {
            type: 'about:blank#validation',
            title: 'Request validation failed',
            status: 400,
            errors: [{ path: `items.${bad}.difficulty`, message: 'Invalid enum value' }],
          });
        const basedOn = (body as { basedOn?: string }).basedOn;
        if (basedOn && versions.get(basedOn)?.unitId !== src.unit.id)
          return problem(400, 'unit_mismatch');
        posted.push(body);
        const problems = fakeValidate(src);
        const id = `v${versions.size + 1}`;
        const rec: VersionSummary = {
          ...VERSION,
          id,
          label: src.unit.packVersion,
          state: 'draft',
          authorId: 'u1',
          createdAt: new Date().toISOString(),
          validation: { ok: problems.length === 0, problems },
        };
        versions.set(id, rec);
        sources.set(id, JSON.parse(JSON.stringify(src)) as UnitSource);
        return json(201, rec);
      }
      if (m && m[2]) {
        if (opts.latencyMs) await new Promise((r) => setTimeout(r, opts.latencyMs));
        const rec = versions.get(m[2]);
        if (!rec) return problem(404, 'Version not found');
        if (m[3] === 'source') {
          if (!canEdit(user)) return problem(403, 'forbidden');
          // The server withholds the source of a version in review from everyone but its author.
          if (rec.state === 'in_review' && rec.authorId !== 'u1')
            return problem(403, 'source_withheld_in_review');
          return json(200, { source: sources.get(rec.id) });
        }
        if (m[3] === 'submit' && method === 'POST') {
          if (opts.failWrites) return problem(opts.failWrites.status, opts.failWrites.title);
          if (rec.authorId !== 'u1') return problem(403, 'only_author_may_submit');
          if (rec.state !== 'draft') return problem(409, `invalid_transition:${rec.state}->submit`);
          if (!rec.validation.ok) return problem(409, 'validation_failed');
          rec.state = 'in_review';
          rec.submittedAt = new Date().toISOString();
          return json(200, { state: 'in_review' });
        }
        return json(200, { version: rec, solves: [], notes: [] });
      }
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
    posted,
    /** Simulates the server revoking every live session (expiry, lockout, admin action). */
    revokeAll: () => sessions.clear(),
  };
}
