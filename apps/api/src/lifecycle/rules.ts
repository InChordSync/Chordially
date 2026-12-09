/**
 * The content lifecycle as pure rules (SAD content governance). Nothing here touches storage,
 * so every rule is unit-testable and the service cannot skip a gate by forgetting to call one.
 *
 *   draft -> in_review -> approved -> published -> withdrawn
 *                 \-> rejected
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
export const ACTIONS = ['submit', 'approve', 'reject', 'publish', 'withdraw'] as const;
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

export interface GateInput {
  action: LifecycleAction;
  state: VersionState;
  actorId: string;
  authorId: string;
  approverId: string | null;
  validationOk: boolean;
  blindSolves: BlindSolveSummary[];
}

/** Returns the reasons an action is refused; an empty list means it may proceed. */
export function gate(i: GateInput): string[] {
  const out: string[] = [];
  if (!TRANSITIONS[i.action].from.includes(i.state))
    return [`invalid_transition:${i.state}->${i.action}`];

  if (i.action === 'submit' || i.action === 'approve' || i.action === 'publish') {
    if (!i.validationOk) out.push('validation_failed');
  }
  if (i.action === 'submit' && i.actorId !== i.authorId) out.push('only_author_may_submit');

  // Two-person rule: the author never approves, rejects or publishes their own work.
  if (['approve', 'reject', 'publish'].includes(i.action) && i.actorId === i.authorId)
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
  if (i.action === 'publish' && (i.approverId === null || i.approverId === i.authorId))
    out.push('two_person_rule');
  return out;
}
