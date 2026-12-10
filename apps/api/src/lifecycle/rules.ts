/**
 * The content lifecycle as pure rules (SAD content governance). Nothing here touches storage,
 * so every rule is unit-testable and the service cannot skip a gate by forgetting to call one.
 *
 *   draft -> in_review -> approved -> published -> withdrawn
 *                 \-> rejected  \-> rejected (approval revoked)
 *
 * A version's source is immutable once created; a change is a new version.
 */
export const STATES = [
  'draft',
  'in_review',
  'approved',
  'published',
  'withdrawn',
  'rejected',
] as const;
export type VersionState = (typeof STATES)[number];
export const ACTIONS = [
  'submit',
  'approve',
  'reject',
  'publish',
  'withdraw',
  'revoke_approval',
] as const;
export type LifecycleAction = (typeof ACTIONS)[number];

export const TRANSITIONS: Record<
  LifecycleAction,
  { from: readonly VersionState[]; to: VersionState }
> = {
  submit: { from: ['draft'], to: 'in_review' },
  approve: { from: ['in_review'], to: 'approved' },
  reject: { from: ['in_review'], to: 'rejected' },
  publish: { from: ['approved'], to: 'published' },
  withdraw: { from: ['published'], to: 'withdrawn' },
  /**
   * Retires an approval that was never published, e.g. one granted before the review gate existed, which publication
   * now refuses. It is not a rejection of a version in review: it has its own action and audit entry, keeps the
   * original decision on the version, and never touches releases. Published versions are withdrawn, not revoked.
   */
  revoke_approval: { from: ['approved'], to: 'rejected' },
};

/** Share of main-bank items a blind solve must cover. */
export const BLIND_SOLVE_COVERAGE = 1;

export interface BlindSolveSummary {
  solverId: string;
  total: number;
  matched: number;
  /** Main-bank items the solve covered, out of the unit's main-bank items. */
  covered: number;
  required: number;
}

/**
 * Severities that hold approval while a shared finding is unresolved. They are the same two that make a submitted
 * review return the version (`changes_requested`), so a reviewer's outcome and the approval gate never disagree.
 */
export const BLOCKING_SEVERITIES: readonly string[] = ['blocking', 'major'];

export interface ReviewSummary {
  versionId: string;
  reviewerId: string;
  contentHash: string;
  status: 'in_progress' | 'submitted';
  outcome: 'clean' | 'changes_requested' | null;
}
export interface FindingSummary {
  versionId: string;
  reviewerId: string;
  severity: string;
  /** `internal` findings are the reviewer's private notes: they never reach the author and never govern approval. */
  visibility: 'author' | 'internal';
  resolved: boolean;
}

/**
 * Whether a finding holds approval: shared with the author, blocking or major, and not resolved. Only the finding's
 * own reviewer can resolve or reopen it, and only while their review is in progress; a submitted review's findings are
 * final for that (immutable) version, and the way past them is a new version.
 */
export const blocksApproval = (f: Pick<FindingSummary, 'severity' | 'visibility' | 'resolved'>) =>
  f.visibility === 'author' && !f.resolved && BLOCKING_SEVERITIES.includes(f.severity);

export interface GateInput {
  action: LifecycleAction;
  state: VersionState;
  actorId: string;
  authorId: string;
  approverId: string | null;
  validationOk: boolean;
  /** Complete enough to be given to learners as approved (bank size per objective, lessons, solutions, feedback). */
  readyForLearners: boolean;
  blindSolves: BlindSolveSummary[];
  /** The version being decided, and its content hash: reviews and findings of anything else never count. */
  versionId: string;
  contentHash: string;
  reviews: ReviewSummary[];
  findings: FindingSummary[];
}

type ReviewInput = Pick<
  GateInput,
  'authorId' | 'versionId' | 'contentHash' | 'reviews' | 'findings'
>;

/** Reviews that count: submitted, by someone other than the author, of this exact version and content. */
export const countedReviews = (i: ReviewInput) =>
  i.reviews.filter(
    (r) =>
      r.versionId === i.versionId &&
      r.status === 'submitted' &&
      r.reviewerId !== i.authorId &&
      r.contentHash === i.contentHash,
  );

/** How many shared findings of the counted reviews hold approval now: a figure, never which or whose. */
export function openBlockingCount(i: ReviewInput): number {
  const by = new Set(countedReviews(i).map((r) => r.reviewerId));
  return i.findings.filter(
    (f) => f.versionId === i.versionId && by.has(f.reviewerId) && blocksApproval(f),
  ).length;
}

/**
 * The review half of the approval gate, re-run at publication. At least one counted review must be clean, and no
 * finding shared by any counted review may still block. Reviews still in progress are drafts: they neither count nor
 * block, and they cannot be submitted once the version has left review.
 */
export function reviewGate(i: ReviewInput): string[] {
  const reviews = countedReviews(i);
  if (reviews.length === 0) return ['review_required'];
  const out: string[] = [];
  if (!reviews.some((r) => r.outcome === 'clean')) out.push('review_changes_requested');
  if (openBlockingCount(i) > 0) out.push('blocking_findings_open');
  return out;
}

/** Returns the reasons an action is refused; an empty list means it may proceed. */
export function gate(i: GateInput): string[] {
  const out: string[] = [];
  if (!TRANSITIONS[i.action].from.includes(i.state))
    return [`invalid_transition:${i.state}->${i.action}`];

  if (i.action === 'submit' || i.action === 'approve' || i.action === 'publish') {
    if (!i.validationOk) out.push('validation_failed');
  }
  // A draft may be reviewed at any size, but nothing is approved for or published to learners until it is complete.
  if ((i.action === 'approve' || i.action === 'publish') && !i.readyForLearners)
    out.push('not_ready_for_learners');
  if (i.action === 'submit' && i.actorId !== i.authorId) out.push('only_author_may_submit');

  // Two-person rule: the author never approves, rejects, publishes or revokes the approval of their own work.
  if (
    ['approve', 'reject', 'publish', 'revoke_approval'].includes(i.action) &&
    i.actorId === i.authorId
  )
    out.push('two_person_rule');

  if (i.action === 'approve') {
    // Independent evidence that the keys are right: someone other than the author solved every item blind and agreed.
    const independent = i.blindSolves.filter((s) => s.solverId !== i.authorId);
    if (independent.length === 0) out.push('blind_solve_required');
    else if (
      !independent.some(
        (s) =>
          s.total > 0 &&
          s.matched === s.total &&
          s.covered >= Math.ceil(s.required * BLIND_SOLVE_COVERAGE),
      )
    )
      out.push('blind_solve_not_clean');
  }
  // Approval needs a completed review with nothing blocking; publication re-checks it, so an approval that never met
  // it (written before this rule, or by any other path) cannot reach learners.
  if (i.action === 'approve' || i.action === 'publish') out.push(...reviewGate(i));
  if (i.action === 'publish' && (i.approverId === null || i.approverId === i.authorId))
    out.push('two_person_rule');
  return out;
}
