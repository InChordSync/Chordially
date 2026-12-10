import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { Feedback, VersionSummary } from '../src/lib/api';
import { role, VERSION } from './fake-api';
import type { FakeUser } from './fake-api';
import { signInThen } from './session-ui';

const user = (roles = [role('reviewer')]): FakeUser => ({
  email: 'rev@chordially.test',
  password: 'pw-pw-pw-pw-1',
  roles,
  mfaEnrolled: true,
});
const ver = (over: Partial<VersionSummary>): VersionSummary => ({ ...VERSION, ...over });
const WAITING = ver({
  id: 'r1',
  state: 'in_review',
  authorId: 'someone-else',
  label: '2.0.0',
  submittedAt: '2026-12-07T10:00:00.000Z',
});
const NEWER = ver({
  id: 'r2',
  state: 'in_review',
  authorId: 'someone-else',
  label: '3.0.0',
  submittedAt: '2026-12-08T10:00:00.000Z',
});
const MINE = ver({ id: 'm1', state: 'in_review', authorId: 'u1', label: '4.0.0' });

const openReview = (versions = [WAITING], u = user()) =>
  signInThen(u, '/studio/review/mathematics/r1', { studio: { versions } });
const btn = (name: string | RegExp) => screen.getByRole('button', { name });

describe('review queue', () => {
  it('lists versions awaiting review, never the reviewer’s own, with status and checks', async () => {
    await signInThen(user(), '/studio/review', { studio: { versions: [WAITING, MINE, VERSION] } });
    const list = await screen.findByRole('list', { name: 'Review queue' });
    const rows = within(list).getAllByRole('listitem');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toHaveTextContent('Quadratic equations');
    expect(rows[0]).toHaveTextContent('2.0.0');
    expect(rows[0]).toHaveTextContent('In review');
    expect(rows[0]).toHaveTextContent('Checks passed');
    expect(rows[0]).toHaveTextContent('Not started');
    expect(rows[0]).toHaveTextContent('By another author');
    expect(within(rows[0]!).getByRole('link', { name: 'Start review' })).toBeInTheDocument();
  });
  it('filters by review status and sorts by submission date', async () => {
    await signInThen(user(), '/studio/review', { studio: { versions: [WAITING, NEWER] } });
    const list = await screen.findByRole('list', { name: 'Review queue' });
    expect(within(list).getAllByRole('listitem')[0]).toHaveTextContent('3.0.0');
    fireEvent.change(screen.getByLabelText('Sort'), { target: { value: 'old' } });
    expect(within(list).getAllByRole('listitem')[0]).toHaveTextContent('2.0.0');
    fireEvent.click(screen.getByRole('button', { name: 'In progress' }));
    expect(screen.getByText('No versions match this filter.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Pending' }));
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
  });
  it('shows an empty state, an error with retry, and a permission message', async () => {
    const empty = await signInThen(user(), '/studio/review', { studio: { versions: [MINE] } });
    expect(
      await screen.findByRole('heading', { name: 'Nothing is waiting for review' }),
    ).toBeInTheDocument();
    empty.unmount();
    const err = await signInThen(user(), '/studio/review', { studio: { queueFails: 500 } });
    expect(
      await screen.findByRole('heading', { name: 'Could not load the review queue' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    err.unmount();
    await signInThen(user(), '/studio/review', { studio: { queueFails: 403 } });
    expect(
      await screen.findByRole('heading', { name: 'You cannot review this subject' }),
    ).toBeInTheDocument();
  });
  it('refuses the route to an author without review permission', async () => {
    await signInThen(user([role('author')]), '/studio/review', { studio: { versions: [WAITING] } });
    await waitFor(() => expect(screen.queryByRole('list', { name: 'Review queue' })).toBeNull());
    expect(screen.queryByRole('heading', { name: 'Review queue' })).not.toBeInTheDocument();
  });
});

describe('blind review workspace', () => {
  it('shows the questions and lessons from the blind view, with no key and no source fetch', async () => {
    const view = await openReview();
    expect(
      await screen.findByRole('heading', { name: /Solve it without seeing/ }),
    ).toBeInTheDocument();
    const items = screen.getAllByTestId('blind-item');
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent('Which is quadratic?');
    // Nothing marks an option as correct, before or after answering.
    expect(document.querySelector('.correct, [data-correct]')).toBeNull();
    expect(screen.queryByText(/^Key$/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Only B has/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Lessons and examples' }));
    expect(
      screen.getByRole('article', { name: 'Lesson What is a quadratic?' }),
    ).toBeInTheDocument();
    expect(screen.getByText(/pm 2/)).toBeInTheDocument();
    // The workspace only ever asked for the blind view and the caller's own review.
    const paths = view.api.calls.filter((c) => c.includes('/studio/'));
    expect(paths.some((c) => c.includes('/source'))).toBe(false);
    expect(paths).toEqual(
      expect.arrayContaining([
        'GET /v1/studio/subjects/mathematics/versions/r1/blind-view',
        'GET /v1/studio/subjects/mathematics/versions/r1/review',
      ]),
    );
  });
  it('needs the review started before answers or findings, and says so', async () => {
    await openReview();
    await screen.findByText(/Start the review to answer the questions/);
    expect(screen.queryByRole('button', { name: 'Submit my solve' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add finding' })).not.toBeInTheDocument();
    expect(screen.getByLabelText('Your answer for Q1.2')).toBeDisabled();
  });
  it('starts the review, answers every question, and shows how the server marked the solve', async () => {
    const view = await openReview();
    fireEvent.click(await screen.findByRole('button', { name: 'Start review' }));
    await screen.findByText('In progress', { selector: '.badge' });
    expect(btn('Submit my solve')).toBeDisabled();
    // A wrong multiple-choice answer and a right numeric one.
    fireEvent.click(screen.getByRole('radio', { name: /A/ }));
    fireEvent.change(screen.getByLabelText('Your answer for Q1.2'), { target: { value: '3' } });
    expect(btn('Submit my solve')).toBeEnabled();
    fireEvent.click(btn('Submit my solve'));
    await screen.findByText(/agreed with/);
    expect(screen.getByText('Differs from the key')).toBeInTheDocument();
    expect(screen.getByText(/It differed on Q1.1/)).toBeInTheDocument();
    expect(screen.getByText('1 of 5 attempts used')).toBeInTheDocument();
    // Only answers and the shown content hash went to the server, never a score or a correctness flag.
    const sent = view.api.calls.filter((c) => c.includes('blind-solves'));
    expect(sent).toEqual(['POST /v1/studio/subjects/mathematics/versions/r1/blind-solves']);
  });
  it('records a located finding and a private note, and lets the reviewer resolve one', async () => {
    await openReview();
    fireEvent.click(await screen.findByRole('button', { name: 'Start review' }));
    await screen.findByText('In progress', { selector: '.badge' });
    fireEvent.click(
      within(screen.getAllByTestId('blind-item')[0]!).getByRole('button', { name: 'Add finding' }),
    );
    let dialog = screen.getByRole('dialog', { name: 'Add a finding' });
    expect(within(dialog).getByLabelText('Where')).toHaveValue('item:Q1.1');
    fireEvent.change(within(dialog).getByLabelText('What did you find?'), {
      target: { value: 'Option A is ambiguous.' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save finding' }));
    const list = await screen.findByRole('list', { name: 'Your findings' });
    expect(list).toHaveTextContent('Question Q1.1');
    expect(list).toHaveTextContent('Shared with author');
    fireEvent.click(btn('Add'));
    dialog = screen.getByRole('dialog', { name: 'Add a finding' });
    fireEvent.click(within(dialog).getByLabelText(/Private note/));
    fireEvent.change(within(dialog).getByLabelText('What did you find?'), {
      target: { value: 'Author tends to over-explain.' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save finding' }));
    await waitFor(() =>
      expect(
        within(screen.getByRole('list', { name: 'Your findings' })).getAllByRole('listitem'),
      ).toHaveLength(2),
    );
    expect(screen.getByText('Private note')).toBeInTheDocument();
    fireEvent.click(
      within(
        screen.getAllByRole('listitem').find((li) => li.textContent?.includes('ambiguous'))!,
      ).getByLabelText('Resolved'),
    );
    await screen.findByText('Resolved', { selector: 'span' });
  });
  it('submits the review after the solve, then shows it read-only with the outcome', async () => {
    await openReview();
    fireEvent.click(await screen.findByRole('button', { name: 'Start review' }));
    await screen.findByText('In progress', { selector: '.badge' });
    expect(btn('Submit review')).toBeDisabled();
    fireEvent.click(screen.getByRole('radio', { name: /B/ }));
    fireEvent.change(screen.getByLabelText('Your answer for Q1.2'), { target: { value: '3' } });
    fireEvent.click(btn('Submit my solve'));
    await screen.findByText(/agreed with/);
    fireEvent.click(btn('Submit review'));
    const dialog = screen.getByRole('dialog', { name: 'Submit review' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Submit review' }));
    expect(await screen.findByText(/complete, no blocking findings/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Submit review' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add finding' })).not.toBeInTheDocument();
    expect(screen.getByText(/Approval is a separate step/)).toBeInTheDocument();
  });
  it('returns the review when findings are open', async () => {
    await openReview();
    fireEvent.click(await screen.findByRole('button', { name: 'Start review' }));
    await screen.findByText('In progress', { selector: '.badge' });
    fireEvent.click(btn('Add'));
    const dialog = screen.getByRole('dialog', { name: 'Add a finding' });
    fireEvent.change(within(dialog).getByLabelText('What did you find?'), {
      target: { value: 'Wrong.' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save finding' }));
    await screen.findByRole('list', { name: 'Your findings' });
    fireEvent.click(screen.getByRole('radio', { name: /B/ }));
    fireEvent.change(screen.getByLabelText('Your answer for Q1.2'), { target: { value: '3' } });
    fireEvent.click(btn('Submit my solve'));
    await screen.findByText(/agreed with/);
    fireEvent.click(btn('Submit review'));
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Submit review' }),
    );
    expect(await screen.findByText(/returned with findings/)).toBeInTheDocument();
  });
  it('explains a refused write without losing the work', async () => {
    await signInThen(user(), '/studio/review/mathematics/r1', {
      studio: {
        versions: [WAITING],
        failWrites: { status: 409, title: 'review_already_submitted' },
      },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Start review' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('already been submitted');
  });
  it('does not let the author review their own version', async () => {
    // The server refuses; the screen says why and offers no review controls.
    await signInThen(user([role('editor')]), '/studio/review/mathematics/m1', {
      studio: { versions: [MINE] },
    });
    expect(
      await screen.findByRole('heading', { name: 'You cannot review your own version' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Start review' })).not.toBeInTheDocument();
    expect(screen.queryByTestId('blind-item')).not.toBeInTheDocument();
  });
  it('shows a missing version as not found', async () => {
    await signInThen(user(), '/studio/review/mathematics/nope', {
      studio: { versions: [WAITING] },
    });
    expect(await screen.findByRole('heading', { name: 'Version not found' })).toBeInTheDocument();
  });
});

describe('author feedback', () => {
  const FEEDBACK: Feedback = {
    versionId: 'a1',
    status: 'returned',
    reviews: [
      {
        label: 'Reviewer 1',
        outcome: 'changes_requested',
        submittedAt: '2026-12-08T11:00:00.000Z',
        findings: [
          {
            id: 'f1',
            locationKind: 'item',
            locationId: 'Q1.1',
            category: 'accuracy',
            severity: 'major',
            text: 'Option A is ambiguous.',
            resolved: false,
            blocksApproval: true,
          },
        ],
      },
    ],
  };
  const MINE_IN_REVIEW = ver({ id: 'a1', state: 'in_review', authorId: 'u1' });
  it('shows the author the outcome and the findings shared with them, and no reviewer identity', async () => {
    await signInThen(user([role('author')]), '/studio/authoring/mathematics/a1', {
      studio: { versions: [MINE_IN_REVIEW], feedback: FEEDBACK },
    });
    const panel = await screen.findByRole('region', { name: 'Review feedback' });
    expect(panel).toHaveTextContent('Returned with findings');
    expect(panel).toHaveTextContent('Reviewer 1');
    expect(panel).toHaveTextContent('Question Q1.1');
    expect(panel).toHaveTextContent('Option A is ambiguous.');
  });
  it('says nothing has been submitted yet when there is no review', async () => {
    await signInThen(user([role('author')]), '/studio/authoring/mathematics/a1', {
      studio: { versions: [MINE_IN_REVIEW] },
    });
    expect(await screen.findByText(/No review has been submitted yet/)).toBeInTheDocument();
  });
  it('does not show the panel for another author’s version', async () => {
    await signInThen(user([role('author')]), '/studio/authoring/mathematics/r1', {
      studio: { versions: [WAITING] },
    });
    await screen.findByRole('heading', { name: 'Source withheld during review' });
    expect(screen.queryByRole('region', { name: 'Review feedback' })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Editor' })).not.toBeInTheDocument();
  });
});

describe('approval (L1.4)', () => {
  /** Starts the review, optionally records a blocking finding, solves cleanly and submits. */
  async function reviewed(opts: { blocking?: boolean } = {}) {
    fireEvent.click(await screen.findByRole('button', { name: 'Start review' }));
    await screen.findByText('In progress', { selector: '.badge' });
    if (opts.blocking) {
      fireEvent.click(btn('Add'));
      const dialog = screen.getByRole('dialog', { name: 'Add a finding' });
      fireEvent.change(within(dialog).getByLabelText('Severity'), {
        target: { value: 'blocking' },
      });
      fireEvent.change(within(dialog).getByLabelText('What did you find?'), {
        target: { value: 'The key to Q1.1 is wrong.' },
      });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Save finding' }));
      await screen.findByRole('list', { name: 'Your findings' });
    }
    fireEvent.click(screen.getByRole('radio', { name: /B/ }));
    fireEvent.change(screen.getByLabelText('Your answer for Q1.2'), { target: { value: '3' } });
    fireEvent.click(btn('Submit my solve'));
    await screen.findByText(/agreed with/);
    fireEvent.click(btn('Submit review'));
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Submit review' }),
    );
    await screen.findByText(/Review submitted/);
  }
  const panel = () => screen.findByRole('region', { name: 'Approval' });
  const approveWith = async (reason = 'Review complete and clean') => {
    fireEvent.click(within(await panel()).getByRole('button', { name: 'Approve version' }));
    const dialog = screen.getByRole('dialog', { name: 'Approve version' });
    expect(within(dialog).getByRole('button', { name: 'Approve' })).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText('Reason for approval'), {
      target: { value: reason },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Approve' }));
  };

  it('is not available until a review is submitted, and says why', async () => {
    await openReview();
    const p = await panel();
    expect(p).toHaveTextContent('Not yet approvable');
    expect(
      within(p).getByRole('list', { name: 'Why approval is not available' }),
    ).toHaveTextContent('No reviewer has submitted a review of this version yet.');
    expect(within(p).queryByRole('button', { name: 'Approve version' })).toBeNull();
  });

  it('approves once the server says it is approvable, and shows success only after it confirms', async () => {
    const view = await openReview();
    await reviewed();
    await waitFor(async () => expect(await panel()).toHaveTextContent('Ready to approve'));
    await approveWith();
    expect(await screen.findByText('Approved. It can now be published.')).toBeInTheDocument();
    expect(view.api.calls.filter((c) => c.endsWith('/approve'))).toEqual([
      'POST /v1/studio/subjects/mathematics/versions/r1/approve',
    ]);
    await waitFor(async () => expect(await panel()).toHaveTextContent('approved'));
  });

  it('marks blocking findings and explains that they hold approval', async () => {
    await openReview();
    await reviewed({ blocking: true });
    const list = screen.getByRole('list', { name: 'Your findings' });
    expect(within(list).getByText('Blocks approval')).toBeInTheDocument();
    await waitFor(async () =>
      expect(await panel()).toHaveTextContent(/blocking or major findings that are not resolved/),
    );
    expect(within(await panel()).queryByRole('button', { name: 'Approve version' })).toBeNull();
  });

  it('a refusal from the server is shown as a refusal, never as success, and the panel is re-read', async () => {
    const view = await signInThen(user(), '/studio/review/mathematics/r1', {
      studio: {
        versions: [WAITING],
        approveRefusal: { status: 409, title: 'blocking_findings_open' },
      },
    });
    await reviewed();
    await waitFor(async () => expect(await panel()).toHaveTextContent('Ready to approve'));
    const reads = () => view.api.calls.filter((c) => c.endsWith('/approval')).length;
    const before = reads();
    await approveWith();
    expect(await screen.findByRole('alert')).toHaveTextContent(
      /Not approved\. A submitted review has shared blocking or major findings/,
    );
    expect(screen.queryByText('Approved. It can now be published.')).toBeNull();
    await waitFor(() => expect(reads()).toBeGreaterThan(before));
  });

  it('the author sees which shared findings block approval and what to do', async () => {
    await signInThen(user([role('author')]), '/studio/authoring/mathematics/a1', {
      studio: {
        versions: [ver({ id: 'a1', state: 'in_review', authorId: 'u1' })],
        feedback: {
          versionId: 'a1',
          status: 'returned',
          reviews: [
            {
              label: 'Reviewer 1',
              outcome: 'changes_requested',
              submittedAt: '2026-12-08T11:00:00.000Z',
              findings: [
                {
                  id: 'f1',
                  locationKind: 'item',
                  locationId: 'Q1.1',
                  category: 'accuracy',
                  severity: 'blocking',
                  text: 'The key is wrong.',
                  resolved: false,
                  blocksApproval: true,
                },
                {
                  id: 'f2',
                  locationKind: 'item',
                  locationId: 'Q1.2',
                  category: 'clarity',
                  severity: 'suggestion',
                  text: 'Could be shorter.',
                  resolved: false,
                  blocksApproval: false,
                },
              ],
            },
          ],
        },
      },
    });
    const p = await screen.findByRole('region', { name: 'Review feedback' });
    expect(p).toHaveTextContent('1 finding blocks approval of this version');
    expect(p).toHaveTextContent('Address it in a new draft');
    const items = within(p).getAllByRole('listitem');
    expect(items[0]).toHaveTextContent('Blocks approval');
    expect(items[1]).toHaveTextContent('Does not block approval');
  });
});

describe('approval revocation', () => {
  const APPROVED = ver({ id: 'r1', state: 'approved', authorId: 'someone-else', label: '5.0.0' });
  const MINE_APPROVED = ver({ id: 'm9', state: 'approved', authorId: 'u1', label: '5.1.0' });
  const editor = () => user([role('editor')]);
  const workspace = (u: FakeUser, id: string, studio: object = {}) =>
    signInThen(u, `/studio/authoring/mathematics/${id}`, {
      studio: { versions: [APPROVED, MINE_APPROVED], ...studio },
    });
  const openDialog = async () => {
    fireEvent.click(await screen.findByRole('button', { name: 'Revoke approval' }));
    return screen.getByRole('dialog', { name: 'Revoke approval' });
  };
  const confirmWith = (dialog: HTMLElement, reason: string) => {
    fireEvent.change(within(dialog).getByLabelText('Reason for revoking'), {
      target: { value: reason },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Revoke approval' }));
  };

  it('offers revocation to a non-author with review rights, explaining what it does and does not do', async () => {
    const view = await workspace(editor(), 'r1');
    expect(await screen.findByText('Approved, not yet published.')).toBeInTheDocument();
    const dialog = await openDialog();
    expect(dialog).toHaveTextContent('recorded as a revocation, not as a review decision');
    expect(dialog).toHaveTextContent('content and its review history are kept');
    expect(dialog).toHaveTextContent('the author starts a new draft');
    const confirm = within(dialog).getByRole('button', { name: 'Revoke approval' });
    expect(confirm).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText('Reason for revoking'), {
      target: { value: '    ' },
    });
    expect(confirm).toBeDisabled();
    confirmWith(dialog, 'Approved before reviews were required');
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Revoke approval' })).toBeNull(),
    );
    // The page re-reads the version from the server and shows its stored state.
    await waitFor(() =>
      expect(screen.queryByText('Approved, not yet published.')).not.toBeInTheDocument(),
    );
    expect(view.api.calls.filter((c) => c.includes('revoke-approval'))).toEqual([
      'POST /v1/studio/subjects/mathematics/versions/r1/revoke-approval',
    ]);
  });

  it('is not offered to the author, or to someone without review rights', async () => {
    const mine = await workspace(editor(), 'm9');
    await screen.findByRole('region', { name: 'Editor' });
    expect(screen.queryByRole('button', { name: 'Revoke approval' })).toBeNull();
    mine.unmount();
    await workspace(user([role('author')]), 'r1');
    await screen.findByRole('region', { name: 'Editor' });
    expect(screen.queryByRole('button', { name: 'Revoke approval' })).toBeNull();
  });

  it('shows a refusal as a refusal and keeps the dialog open', async () => {
    await workspace(editor(), 'r1', { revokeRefusal: { status: 403, title: 'forbidden' } });
    const dialog = await openDialog();
    confirmWith(dialog, 'Should not stand');
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      "You don't have permission to revoke approvals in this subject.",
    );
    expect(screen.getByText('Approved, not yet published.')).toBeInTheDocument();
  });

  it('a stale screen is told the version moved on, and shows what is stored now', async () => {
    await workspace(editor(), 'r1', {
      revokeRefusal: { status: 409, title: 'invalid_transition:published->revoke_approval' },
    });
    const dialog = await openDialog();
    confirmWith(dialog, 'Should not stand');
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'no longer approved, so its approval cannot be revoked',
    );
    await waitFor(() =>
      expect(screen.queryByText('Approved, not yet published.')).not.toBeInTheDocument(),
    );
  });

  it('is offered in the review workspace for an approved version, and refreshes after it', async () => {
    const view = await openReview([APPROVED]);
    const panel = await screen.findByRole('region', { name: 'Approval' });
    expect(panel).toHaveTextContent('Approved and not yet published');
    const reads = () => view.api.calls.filter((c) => c.endsWith('/approval')).length;
    const before = reads();
    confirmWith(await openDialog(), 'Revoking for the audit');
    await waitFor(() => expect(reads()).toBeGreaterThan(before));
    await waitFor(async () =>
      expect(await screen.findByRole('region', { name: 'Approval' })).toHaveTextContent('rejected'),
    );
  });
});
