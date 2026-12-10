import type {
  Assignment,
  Feedback,
  Finding,
  Me,
  ReviewLabel,
  VersionSummary,
} from '../src/lib/api';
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
    /** What the author's feedback route returns. */
    feedback?: Feedback;
    /** Fail review queue reads with this status. */
    queueFails?: number;
    /** Delay version reads, to test loading states. */
    latencyMs?: number;
    /** Refuse the next approval with this problem, whatever the approval view said: a stale screen. */
    approveRefusal?: { status: number; title: string };
    /** Refuse the next revocation with this problem: a stale screen or a missing permission. */
    revokeRefusal?: { status: number; title: string };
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

  /** The one reviewer's work, by version: what the real server stores per reviewer. */
  const reviews = new Map<
    string,
    {
      status: 'in_progress' | 'submitted';
      outcome: string | null;
      findings: Finding[];
      solves: number;
      lastSolve: unknown;
    }
  >();
  const canReview = (user: FakeUser) =>
    user.roles.some((r) => ['reviewer', 'sme', 'editor'].includes(r.role));
  const labelOf = (id: string): ReviewLabel => {
    const r = reviews.get(id);
    return !r
      ? 'not_started'
      : r.status === 'in_progress'
        ? 'in_progress'
        : r.outcome === 'clean'
          ? 'complete'
          : 'returned';
  };
  const mineOf = (id: string) => {
    const v = versions.get(id) as VersionSummary;
    const r = reviews.get(id);
    return {
      versionId: id,
      contentHash: v.contentHash,
      state: v.state,
      status: labelOf(id),
      outcome: r?.outcome ?? null,
      startedAt: r ? '2026-12-08T10:00:00.000Z' : null,
      submittedAt: r?.status === 'submitted' ? '2026-12-08T11:00:00.000Z' : null,
      solve: r?.lastSolve ?? null,
      attempts: r?.solves ?? 0,
      findings: r?.findings ?? [],
    };
  };
  /** The server's definition, mirrored: shared, blocking or major, and unresolved. */
  const blocks = (f: Finding) =>
    f.visibility === 'author' && !f.resolved && ['blocking', 'major'].includes(f.severity);
  /** The approval gate as the real server reports it, for the single reviewer this fake models. */
  const approvalOf = (id: string) => {
    const v = versions.get(id) as VersionSummary;
    const r = reviews.get(id);
    const submitted = r?.status === 'submitted';
    const open = submitted ? (r?.findings ?? []).filter(blocks).length : 0;
    const reasons =
      v.state !== 'in_review'
        ? [`invalid_transition:${v.state}->approve`]
        : !submitted
          ? ['review_required']
          : [
              ...(r?.outcome === 'clean' ? [] : ['review_changes_requested']),
              ...(open ? ['blocking_findings_open'] : []),
            ];
    return {
      versionId: id,
      state: v.state,
      eligible: reasons.length === 0,
      reasons,
      submittedReviews: submitted ? 1 : 0,
      cleanReviews: submitted && r?.outcome === 'clean' ? 1 : 0,
      openBlockingFindings: open,
      reviewsInProgress: r?.status === 'in_progress' ? 1 : 0,
    };
  };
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
      const rv = url.match(
        /^\/v1\/studio\/subjects\/([^/]+)\/(?:(review-queue)|versions\/([^/]+)\/(blind-view|review|blind-solves|feedback|approval|approve|revoke-approval)(?:\/(findings|submit)(?:\/([^/]+))?)?)$/,
      );
      if (rv) {
        const [, subject, queue, id, what, sub, fid] = rv;
        if (subject !== 'mathematics') return problem(403, 'forbidden');
        if (queue) {
          if (opts.queueFails) return problem(opts.queueFails, 'forbidden');
          if (!canReview(user)) return problem(403, 'forbidden');
          return json(200, {
            reviews: [...versions.values()]
              .filter((v) => v.authorId !== 'u1' && (v.state === 'in_review' || reviews.has(v.id)))
              .map((v) => ({
                id: v.id,
                unitId: v.unitId,
                label: v.label,
                state: v.state,
                submittedAt: v.submittedAt,
                validation: { ok: v.validation.ok, problems: v.validation.problems.length },
                review: labelOf(v.id),
                solved: (reviews.get(v.id)?.solves ?? 0) > 0,
              })),
          });
        }
        const v = versions.get(id as string);
        if (!v) return problem(404, 'Version not found');
        if (what === 'feedback') {
          if (v.authorId !== 'u1') return problem(403, 'only_author_may_read_feedback');
          return json(
            200,
            opts.feedback ?? { versionId: v.id, status: 'not_started', reviews: [] },
          );
        }
        if (!canReview(user)) return problem(403, 'forbidden');
        if (v.authorId === 'u1') return problem(403, 'two_person_rule');
        if (what === 'approval') return json(200, approvalOf(v.id));
        if (what === 'approve' && method === 'POST') {
          const b = body as Record<string, unknown>;
          if (Object.keys(b).some((k) => k !== 'reason') || String(b['reason'] ?? '').length < 5)
            return problem(400, 'Request validation failed');
          if (opts.approveRefusal) {
            const refusal = opts.approveRefusal;
            delete opts.approveRefusal;
            return problem(refusal.status, refusal.title);
          }
          const a = approvalOf(v.id);
          if (!a.eligible) return problem(409, a.reasons.join(','));
          v.state = 'approved';
          return json(200, { id: v.id, state: 'approved' });
        }
        if (what === 'revoke-approval' && method === 'POST') {
          const b = body as Record<string, unknown>;
          if (
            Object.keys(b).some((k) => k !== 'reason') ||
            String(b['reason'] ?? '').trim().length < 5
          )
            return problem(400, 'Request validation failed');
          if (opts.revokeRefusal) {
            const refusal = opts.revokeRefusal;
            delete opts.revokeRefusal;
            if (refusal.title.startsWith('invalid_transition')) v.state = 'rejected';
            return problem(refusal.status, refusal.title);
          }
          if (v.state !== 'approved')
            return problem(409, `invalid_transition:${v.state}->revoke_approval`);
          v.state = 'rejected';
          return json(200, { id: v.id, state: 'rejected' });
        }
        const src = sources.get(v.id) as UnitSource;
        if (what === 'blind-view')
          return json(200, {
            versionId: v.id,
            contentHash: v.contentHash,
            unit: {
              id: src.unit.id,
              title: src.unit.title,
              objectives: src.unit.objectives.map((o) => ({
                id: o.id,
                title: o.title,
                titleHtml: o.title,
              })),
              lessons: src.lessons.map((l) => ({
                id: l.id,
                title: l.title,
                sections: l.sections.map((x) => ({ title: x.title, html: x.body })),
                workedExamples: src.workedExamples
                  .filter((w) => l.workedExampleIds.includes(w.id))
                  .map((w) => ({ id: w.id, promptHtml: w.prompt, answeredHtml: w.answered })),
              })),
              misconceptions: src.misconceptions,
            },
            items: src.items
              .filter((i) => i.bank === 'main')
              .map((i) => ({
                id: i.id,
                objectiveId: i.objectiveId,
                difficulty: i.difficulty,
                responseType: i.responseType,
                stemHtml: i.stem,
                ...(i.responseType === 'multiple_choice'
                  ? { choices: i.choices.map((c) => ({ id: c.id, html: c.text })) }
                  : {}),
              })),
          });
        if (what === 'review' && !sub && method === 'GET') return json(200, mineOf(v.id));
        if (what === 'review' && !sub && method === 'POST') {
          if (opts.failWrites) return problem(opts.failWrites.status, opts.failWrites.title);
          if (v.state !== 'in_review') return problem(409, `invalid_transition:${v.state}->review`);
          if (!reviews.has(v.id))
            reviews.set(v.id, {
              status: 'in_progress',
              outcome: null,
              findings: [],
              solves: 0,
              lastSolve: null,
            });
          return json(200, mineOf(v.id));
        }
        const r = reviews.get(v.id);
        if (what === 'blind-solves') {
          if (opts.failWrites) return problem(opts.failWrites.status, opts.failWrites.title);
          const b = body as unknown as {
            answers: Record<string, string>;
            contentHash?: string;
            [k: string]: unknown;
          };
          if (Object.keys(b).some((k) => !['answers', 'contentHash'].includes(k)))
            return problem(400, 'Request validation failed');
          if (!r) return problem(409, 'review_not_started');
          if (r.solves >= 5) return problem(409, 'blind_solve_attempts_exhausted');
          const main = src.items.filter((i) => i.bank === 'main');
          const wrong = main
            .filter((i) =>
              i.responseType === 'multiple_choice'
                ? i.choices.find((c) => c.correct)?.id !== b.answers[i.id]
                : Number(b.answers[i.id]) !== i.accepted[0]?.value,
            )
            .map((i) => i.id);
          r.solves += 1;
          r.lastSolve = {
            contentHash: v.contentHash,
            total: main.length,
            matched: main.length - wrong.length,
            covered: main.length,
            required: main.length,
            mismatchedItemIds: wrong,
            clean: wrong.length === 0,
          };
          return json(201, r.lastSolve);
        }
        if (what === 'review' && sub === 'findings') {
          if (!r) return problem(409, 'review_not_started');
          if (r.status === 'submitted') return problem(409, 'review_already_submitted');
          if (fid) {
            const f = r.findings.find((x) => x.id === fid);
            if (!f) return problem(404, 'Finding not found');
            Object.assign(f, body);
            f.blocksApproval = blocks(f);
            return json(200, f);
          }
          const f = {
            ...(body as unknown as Finding),
            id: `f${r.findings.length + 1}`,
            resolved: false,
            blocksApproval: false,
            createdAt: '2026-12-08T10:30:00.000Z',
          };
          f.blocksApproval = blocks(f);
          posted.push(f);
          r.findings.push(f);
          return json(201, f);
        }
        if (what === 'review' && sub === 'submit') {
          if (!r || r.solves === 0) return problem(409, 'blind_solve_required');
          if (r.status === 'submitted') return problem(409, 'review_already_submitted');
          const open = r.findings.some(
            (f) =>
              f.visibility === 'author' &&
              !f.resolved &&
              ['blocking', 'major'].includes(f.severity),
          );
          r.status = 'submitted';
          r.outcome =
            (r.lastSolve as { clean: boolean }).clean && !open ? 'clean' : 'changes_requested';
          return json(200, mineOf(v.id));
        }
        return problem(404, 'Not found');
      }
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
