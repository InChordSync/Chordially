import { describe, expect, it } from 'vitest';
import {
  ACTIONS,
  STATES,
  TRANSITIONS,
  blocksApproval,
  gate,
  openBlockingCount,
  reviewGate,
} from '../src/lifecycle/rules';
import type { FindingSummary, GateInput, ReviewSummary } from '../src/lifecycle/rules';

const clean = { solverId: 'reviewer', total: 10, matched: 10, covered: 10, required: 10 };
/** A submitted, clean review of version v (hash h) by `reviewer`: what every approval now needs. */
const review = (over: Partial<ReviewSummary> = {}): ReviewSummary => ({
  versionId: 'v',
  reviewerId: 'reviewer',
  contentHash: 'h',
  status: 'submitted',
  outcome: 'clean',
  ...over,
});
const finding = (over: Partial<FindingSummary> = {}): FindingSummary => ({
  versionId: 'v',
  reviewerId: 'reviewer',
  severity: 'blocking',
  visibility: 'author',
  resolved: false,
  ...over,
});
const input = (over: Partial<GateInput> = {}): GateInput => ({
  action: 'approve',
  state: 'in_review',
  actorId: 'reviewer',
  authorId: 'author',
  approverId: null,
  validationOk: true,
  readyForLearners: true,
  blindSolves: [clean],
  versionId: 'v',
  contentHash: 'h',
  reviews: [review()],
  findings: [],
  ...over,
});

describe('L9 release readiness in the lifecycle gate', () => {
  it('lets an incomplete draft be submitted and reviewed, but never approved or published', () => {
    expect(
      gate(input({ action: 'submit', state: 'draft', actorId: 'author', readyForLearners: false })),
    ).not.toContain('not_ready_for_learners');
    expect(gate(input({ readyForLearners: false }))).toContain('not_ready_for_learners');
    expect(
      gate(input({ action: 'publish', state: 'approved', readyForLearners: false })),
    ).toContain('not_ready_for_learners');
  });
});

describe('lifecycle state machine', () => {
  it('allows each action only from its own state', () => {
    for (const action of ACTIONS)
      for (const state of STATES) {
        const ok = TRANSITIONS[action].from.includes(state);
        const violations = gate(
          input({
            action,
            state,
            approverId: 'reviewer',
            actorId: action === 'submit' ? 'author' : 'reviewer',
          }),
        );
        expect(
          violations.some((v) => v.startsWith('invalid_transition')),
          `${action} from ${state}`,
        ).toBe(!ok);
      }
  });
  it('has no way out of rejected or withdrawn, and nothing goes back to draft', () => {
    for (const t of Object.values(TRANSITIONS)) expect(t.to).not.toBe('draft');
    for (const action of ACTIONS)
      for (const dead of ['rejected', 'withdrawn'] as const)
        expect(TRANSITIONS[action].from).not.toContain(dead);
  });
});

describe('two-person rule', () => {
  it('the author cannot approve, reject or publish their own version', () => {
    expect(gate(input({ actorId: 'author' }))).toContain('two_person_rule');
    expect(gate(input({ action: 'reject', actorId: 'author' }))).toContain('two_person_rule');
    expect(
      gate(
        input({ action: 'publish', state: 'approved', actorId: 'author', approverId: 'reviewer' }),
      ),
    ).toContain('two_person_rule');
  });
  it('only the author submits', () => {
    expect(
      gate(input({ action: 'submit', state: 'draft', actorId: 'author', blindSolves: [] })),
    ).toEqual([]);
    expect(
      gate(input({ action: 'submit', state: 'draft', actorId: 'someone', blindSolves: [] })),
    ).toContain('only_author_may_submit');
  });
  it('publication needs an approver who is not the author', () => {
    expect(
      gate(input({ action: 'publish', state: 'approved', actorId: 'publisher', approverId: null })),
    ).toContain('two_person_rule');
    expect(
      gate(
        input({ action: 'publish', state: 'approved', actorId: 'publisher', approverId: 'author' }),
      ),
    ).toContain('two_person_rule');
    expect(
      gate(
        input({
          action: 'publish',
          state: 'approved',
          actorId: 'publisher',
          approverId: 'reviewer',
        }),
      ),
    ).toEqual([]);
  });
});

describe('blind-solve gate', () => {
  it('refuses approval without any independent solve', () => {
    expect(gate(input({ blindSolves: [] }))).toEqual(['blind_solve_required']);
  });
  it('does not count the author’s own solve', () => {
    expect(gate(input({ blindSolves: [{ ...clean, solverId: 'author' }] }))).toEqual([
      'blind_solve_required',
    ]);
  });
  it('refuses a solve that disagreed with any key, or did not cover the whole main bank', () => {
    expect(gate(input({ blindSolves: [{ ...clean, matched: 9 }] }))).toEqual([
      'blind_solve_not_clean',
    ]);
    expect(gate(input({ blindSolves: [{ ...clean, total: 8, matched: 8, covered: 8 }] }))).toEqual([
      'blind_solve_not_clean',
    ]);
    expect(
      gate(input({ blindSolves: [{ ...clean, total: 0, matched: 0, covered: 0, required: 0 }] })),
    ).toEqual(['blind_solve_not_clean']);
  });
  it('one clean independent solve is enough, even beside a failed one', () => {
    expect(gate(input({ blindSolves: [{ ...clean, solverId: 'x', matched: 3 }, clean] }))).toEqual(
      [],
    );
  });
});

describe('validation gate', () => {
  it('blocks submit, approve and publish when validation fails', () => {
    expect(
      gate(input({ action: 'submit', state: 'draft', actorId: 'author', validationOk: false })),
    ).toContain('validation_failed');
    expect(gate(input({ validationOk: false }))).toContain('validation_failed');
    expect(
      gate(
        input({
          action: 'publish',
          state: 'approved',
          actorId: 'publisher',
          approverId: 'reviewer',
          validationOk: false,
        }),
      ),
    ).toContain('validation_failed');
  });
  it('does not block withdrawal, which must always be possible', () => {
    expect(
      gate(
        input({
          action: 'withdraw',
          state: 'published',
          actorId: 'publisher',
          validationOk: false,
        }),
      ),
    ).toEqual([]);
  });
});

describe('review gate (L1.4)', () => {
  it('refuses approval and publication without a submitted review', () => {
    expect(gate(input({ reviews: [] }))).toEqual(['review_required']);
    expect(gate(input({ reviews: [review({ status: 'in_progress', outcome: null })] }))).toEqual([
      'review_required',
    ]);
    expect(
      gate(
        input({
          action: 'publish',
          state: 'approved',
          actorId: 'publisher',
          approverId: 'reviewer',
          reviews: [],
        }),
      ),
    ).toEqual(['review_required']);
  });
  it('reports every unmet gate together, so the approver sees all of them', () => {
    expect(gate(input({ reviews: [], blindSolves: [] }))).toEqual([
      'blind_solve_required',
      'review_required',
    ]);
  });
  it('never counts the author’s own review, another version’s review, or a review of other content', () => {
    expect(gate(input({ reviews: [review({ reviewerId: 'author' })] }))).toEqual([
      'review_required',
    ]);
    expect(gate(input({ reviews: [review({ versionId: 'other' })] }))).toEqual(['review_required']);
    expect(gate(input({ reviews: [review({ contentHash: 'stale' })] }))).toEqual([
      'review_required',
    ]);
  });
  it('needs at least one clean review: a version only ever returned is not approvable', () => {
    expect(gate(input({ reviews: [review({ outcome: 'changes_requested' })] }))).toEqual([
      'review_changes_requested',
    ]);
    expect(
      gate(
        input({
          reviews: [review({ reviewerId: 'r2', outcome: 'changes_requested' }), review()],
        }),
      ),
    ).toEqual([]);
  });
  it('unresolved shared blocking and major findings block; resolved ones do not; reopened ones block again', () => {
    expect(gate(input({ findings: [finding()] }))).toEqual(['blocking_findings_open']);
    expect(gate(input({ findings: [finding({ severity: 'major' })] }))).toEqual([
      'blocking_findings_open',
    ]);
    expect(gate(input({ findings: [finding({ resolved: true })] }))).toEqual([]);
    // Reopening is the finding going back to unresolved: it blocks exactly as before.
    expect(gate(input({ findings: [finding({ resolved: false })] }))).toEqual([
      'blocking_findings_open',
    ]);
  });
  it('minor findings, suggestions and private notes never block', () => {
    for (const f of [
      finding({ severity: 'minor' }),
      finding({ severity: 'suggestion' }),
      finding({ visibility: 'internal' }),
      finding({ visibility: 'internal', severity: 'major' }),
    ])
      expect(gate(input({ findings: [f] })), JSON.stringify(f)).toEqual([]);
  });
  it('a blocking finding from any submitted review blocks, even beside another clean review', () => {
    expect(
      gate(
        input({
          reviews: [review(), review({ reviewerId: 'r2', outcome: 'changes_requested' })],
          findings: [finding({ reviewerId: 'r2' })],
        }),
      ),
    ).toEqual(['blocking_findings_open']);
  });
  it('findings of a review still in progress, or of another version, do not count', () => {
    expect(
      gate(
        input({
          reviews: [review(), review({ reviewerId: 'r2', status: 'in_progress', outcome: null })],
          findings: [finding({ reviewerId: 'r2' })],
        }),
      ),
    ).toEqual([]);
    expect(gate(input({ findings: [finding({ versionId: 'other' })] }))).toEqual([]);
  });
  it('publication re-runs the review gate', () => {
    expect(
      gate(
        input({
          action: 'publish',
          state: 'approved',
          actorId: 'publisher',
          approverId: 'reviewer',
          findings: [finding()],
        }),
      ),
    ).toEqual(['blocking_findings_open']);
  });
  it('does not touch submit, reject or withdraw', () => {
    expect(
      gate(input({ action: 'submit', state: 'draft', actorId: 'author', reviews: [] })),
    ).toEqual([]);
    expect(gate(input({ action: 'reject', reviews: [], findings: [finding()] }))).toEqual([]);
    expect(
      gate(input({ action: 'withdraw', state: 'published', actorId: 'p', reviews: [] })),
    ).toEqual([]);
  });
  it('counts open blocking findings without saying which or whose', () => {
    const i = input({
      findings: [finding(), finding({ severity: 'minor' }), finding({ resolved: true })],
    });
    expect(openBlockingCount(i)).toBe(1);
    expect(reviewGate(i)).toEqual(['blocking_findings_open']);
    expect(blocksApproval(finding({ visibility: 'internal' }))).toBe(false);
  });
});

describe('approval revocation', () => {
  const revoke = (over: Partial<GateInput> = {}) =>
    gate(input({ action: 'revoke_approval', state: 'approved', approverId: 'reviewer', ...over }));
  it('moves approved to rejected only', () => {
    expect(TRANSITIONS.revoke_approval).toEqual({ from: ['approved'], to: 'rejected' });
    expect(revoke()).toEqual([]);
    for (const state of STATES.filter((s) => s !== 'approved'))
      expect(revoke({ state }), state).toEqual([`invalid_transition:${state}->revoke_approval`]);
  });
  it('is refused to the author', () => {
    expect(revoke({ actorId: 'author' })).toEqual(['two_person_rule']);
  });
  it('needs no review, solve or validation: it retires an approval and never publishes', () => {
    expect(revoke({ reviews: [], blindSolves: [], validationOk: false, findings: [] })).toEqual([]);
  });
  it('leaves ordinary rejection starting from in_review only', () => {
    expect(TRANSITIONS.reject.from).toEqual(['in_review']);
  });
});
