import { ApiError } from './api';

/** Plain-language messages for the failures the sign-in and MFA screens can meet. Never reveals which part was wrong. */
export function signInMessage(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.status === 401) return 'The email or password is incorrect.';
    if (e.status === 429) return 'Too many attempts. Wait a minute and try again.';
    if (e.status === 400) return 'Enter a valid email address and your password.';
    return 'Something went wrong on our side. Try again in a moment.';
  }
  return "Can't reach the server. Check your connection and try again.";
}

export function codeMessage(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.title === 'invalid_code')
      return "That code didn't work. Check the code is current and your device's clock is correct.";
    if (e.title === 'locked' || e.status === 429)
      return 'Too many attempts. Wait 15 minutes, then sign in again.';
    if (e.status === 400) return 'Enter the 6-digit code.';
    return 'Something went wrong on our side. Try again in a moment.';
  }
  return "Can't reach the server. Check your connection and try again.";
}

export function describeError(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.status === 403) return "You don't have permission to see this.";
    return 'The server could not complete the request.';
  }
  return "Can't reach the server. Check your connection and try again.";
}

/** Why approval is not available, one plain sentence per reason code from the server's approval gate. */
const APPROVAL_REASON: Record<string, string> = {
  review_required: 'No reviewer has submitted a review of this version yet.',
  review_changes_requested:
    'Every submitted review returned this version. At least one review must be complete.',
  blocking_findings_open:
    'A submitted review has shared blocking or major findings that are not resolved. The author addresses them in a new version.',
  blind_solve_required: 'No one other than the author has solved this version blind yet.',
  blind_solve_not_clean:
    'No independent blind solve agrees with every answer key and covers every question.',
  validation_failed: 'This version has validation problems.',
  not_ready_for_learners:
    'Not ready for learners yet: every objective needs at least 12 questions, a lesson with worked examples, and a solution and feedback for every question.',
  two_person_rule: 'You wrote this version, so someone else has to approve it.',
};

/** Plain-language reasons for an approval refusal or an unavailable approval. Unknown codes are kept generic. */
export function approvalReasons(codes: string[]): string[] {
  return codes.map((c) =>
    c.startsWith('invalid_transition')
      ? 'This version is no longer in review.'
      : (APPROVAL_REASON[c] ?? 'The server refused approval.'),
  );
}

/** What the Studio authoring calls can say when they fail, in plain words. */
export function studioMessage(e: unknown): string {
  if (e instanceof ApiError) {
    const reasons = e.title.split(',');
    if (e.status === 403 && reasons.includes('only_author_may_submit'))
      return "Only this version's author can submit it. Open your own draft to submit.";
    if (e.status === 403 && e.title === 'two_person_rule')
      return 'You wrote this version, so you cannot review it. Another reviewer has to.';
    if (e.status === 403 && e.title === 'only_author_may_read_feedback')
      return 'Only the version’s author can read its review feedback.';
    if (e.status === 409 && e.title === 'blind_solve_attempts_exhausted')
      return 'You have used all your attempts at this solve. Record your findings instead.';
    if (e.status === 409 && e.title === 'blind_solve_required')
      return 'Submit your independent solve before you submit the review.';
    if (e.status === 409 && e.title === 'review_already_submitted')
      return 'This review has already been submitted and can no longer be changed.';
    if (e.status === 409 && e.title === 'review_not_started') return 'Start the review first.';
    if (e.status === 409 && e.title === 'review_changed')
      return 'Your solve or findings changed while you submitted. Check them and submit again.';
    if (
      e.status === 409 &&
      reasons.some((r) =>
        ['review_required', 'review_changes_requested', 'blocking_findings_open'].includes(r),
      )
    )
      return `Not approved. ${approvalReasons(reasons).join(' ')}`;
    if (e.status === 409 && e.title === 'version_changed')
      return 'This version changed since you opened it. Reload to review the current content.';
    if (e.status === 409 && e.title === 'unknown_location')
      return 'That part of the unit does not exist in this version.';
    if (e.status === 403 && e.title === 'source_withheld_in_review')
      return 'This version is in review, so only its author can open its source. Reviewers see the answer-free blind view instead.';
    if (e.status === 403) return "You don't have permission to do that in this subject.";
    if (e.status === 404) return 'That version was not found. It may belong to another subject.';
    if (e.status === 409 && reasons.includes('validation_failed'))
      return 'This version has validation problems. Fix them and save a new draft before submitting.';
    if (e.status === 409 && reasons.some((r) => r.startsWith('invalid_transition')))
      return 'This version has already moved on. Reload to see its current state.';
    if (e.status === 400 && e.title === 'subject_mismatch')
      return "This unit belongs to a different subject than the one you're working in.";
    if (e.status === 400 && e.title === 'unit_mismatch')
      return "A draft can't change its unit id. Put the unit id back to what it was, or import the document as a new unit.";
    if (e.status === 413)
      return 'This document is larger than the server accepts (256 KB). Remove content or split the unit, then try again.';
    if (e.status === 400) return 'The server could not accept this document. See the list below.';
    if (e.status === 429) return 'Too many requests. Wait a moment and try again.';
    return 'Something went wrong on our side. Try again in a moment.';
  }
  return "Can't reach the server. Your edits are still here. Check your connection and try again.";
}

/** Plain words for the Console's refusals. The server decides every one of them. */
const CONSOLE_REASON: Record<string, string> = {
  mfa_waiver_not_allowed:
    'The server operator has not allowed two-step verification to be switched off. It is set in the API configuration, not here.',
  mfa_required: 'Complete two-step verification in this session before changing this.',
  global_scope_required:
    'This change applies to the whole platform, so it needs an administrator for every subject.',
  self_assignment: 'You cannot change your own roles. Ask another administrator.',
  self_disable: 'You cannot disable your own account. Ask another administrator.',
  last_global_admin:
    'This would leave no administrator with MFA for the whole platform. Give someone else that role first.',
  staff_disabled: 'This account is disabled, so it cannot be given a role.',
  forbidden: "You don't have permission to do this in that subject.",
};

export function consoleMessage(e: unknown): string {
  if (e instanceof ApiError) {
    const detail = (e.problem as { detail?: string } | undefined)?.detail ?? '';
    const code = CONSOLE_REASON[e.title] ? e.title : CONSOLE_REASON[detail] ? detail : '';
    if (code) return CONSOLE_REASON[code] as string;
    if (e.status === 409 && /exists/i.test(detail))
      return 'A staff account with that email already exists.';
    if (e.status === 404)
      return 'That record no longer exists, or is outside the subjects you administer.';
    if (e.status === 400) return e.fieldErrors[0]?.message ?? 'Check the highlighted fields.';
    if (e.status === 403) return "You don't have permission to do this.";
    return 'The server could not complete the request.';
  }
  return "Can't reach the server. Check your connection and try again.";
}

/** Why publication is not available, one plain sentence per reason code from the server's publication gate. */
export function publishReasons(codes: string[]): string[] {
  return codes.map((c) =>
    c.startsWith('invalid_transition')
      ? 'Only an approved version that has not been published can be published.'
      : c === 'two_person_rule'
        ? 'You wrote this version, or no one other than its author approved it, so someone else has to publish it.'
        : (APPROVAL_REASON[c] ?? 'The server refused publication.'),
  );
}

/** Plain words for refusals of publish, promote, withdraw and rollback. The server decides every one of them. */
const RELEASE_REASON: Record<string, string> = {
  pointer_moved:
    'Someone changed this environment after you opened the page. It has been refreshed: check what is live now and try again.',
  release_withdrawn: 'That release has been withdrawn, so it can no longer be served.',
  release_not_on_staging:
    'That release is no longer on staging. Only the release staging serves can be promoted.',
  not_newer_than_production_use_rollback:
    'Production already serves this release or a newer one. To go back, roll production back instead.',
  not_older_than_production_use_promote:
    'A rollback only goes back to an older release. Newer content reaches production by promotion from staging.',
  not_served_in_production:
    'Production has never served that release, so it cannot be rolled back to. It reaches production by promotion from staging.',
  already_live: 'That content is already live in this environment.',
  production_unavailable:
    'Production is not available on this deployment, so nothing can be promoted to it or rolled back there.',
  two_person_rule: 'You wrote this content, so someone else has to put it in front of learners.',
  release_sequence_taken_retry:
    'Another release was created at the same moment. Nothing was changed: try again.',
  state_changed: 'This version changed state while you were working. The page has been refreshed.',
  pack_build_failed:
    'The learner pack could not be built from this version, so it was not published.',
};

export function releaseMessage(e: unknown): string {
  if (e instanceof ApiError) {
    const reasons = e.title.split(',');
    const known = reasons.find((r) => RELEASE_REASON[r]);
    if (known) return RELEASE_REASON[known] as string;
    if (e.status === 409 && reasons.some((r) => r.startsWith('invalid_transition')))
      return 'This version has already moved on. The page has been refreshed.';
    if (e.status === 409 && reasons.length)
      return `Not published. ${publishReasons(reasons).join(' ')}`;
    if (e.status === 403) return "You don't have permission to do that in this subject.";
    if (e.status === 404) return 'That release or version no longer exists in this subject.';
    if (e.status === 400) return e.fieldErrors[0]?.message ?? 'The request was not accepted.';
    if (e.status === 429) return 'Too many requests. Wait a moment and try again.';
    return 'The server could not complete the request. Nothing is assumed to have changed.';
  }
  return "Can't reach the server. Nothing is assumed to have changed: check your connection and try again.";
}
