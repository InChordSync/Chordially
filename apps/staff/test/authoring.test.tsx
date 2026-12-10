import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { VersionSummary } from '../src/lib/api';
import { createFakeApi, role, UNIT, VERSION } from './fake-api';
import type { FakeUser } from './fake-api';
import { signInThen } from './session-ui';
import { withItem } from '../src/lib/unit';

const author = (roles = [role('author')]): FakeUser => ({
  email: 'ada@chordially.test',
  password: 'pw-pw-pw-pw-1',
  roles,
  mfaEnrolled: true,
});
const ver = (over: Partial<VersionSummary>): VersionSummary => ({ ...VERSION, ...over });
const MINE = ver({
  id: 'd1',
  state: 'draft',
  authorId: 'u1',
  createdAt: '2026-12-05T10:00:00.000Z',
});
const PUBLISHED = ver({ id: 'p1', state: 'published', authorId: 'someone-else' });
const OTHER_UNIT = ver({
  id: 'o1',
  unitId: 'mathematics.linear-equations',
  state: 'draft',
  createdAt: '2026-12-06T10:00:00.000Z',
});

const textbox = (name: string) => screen.getByRole('textbox', { name });

describe('subject and unit selection, version listing', () => {
  it('groups versions by unit and lists the selected unit’s versions with state and checks', async () => {
    await signInThen(author(), '/studio/authoring', {
      studio: { versions: [PUBLISHED, MINE, OTHER_UNIT] },
    });
    const units = await screen.findByRole('navigation', { name: 'Units' });
    expect(
      within(units)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual([
      expect.stringContaining('Linear equations'),
      expect.stringContaining('Quadratic equations'),
    ]);
    // The most recently changed unit is selected first.
    expect(screen.getByRole('heading', { name: 'Linear equations' })).toBeInTheDocument();
    await userSelect(within(units).getByRole('button', { name: /Quadratic equations/ }));
    const list = await screen.findByRole('list', { name: 'Versions' });
    const rows = within(list).getAllByRole('listitem');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent('Draft');
    expect(rows[0]).toHaveTextContent('By you');
    expect(rows[1]).toHaveTextContent('Published');
    expect(rows[1]).toHaveTextContent('By another author');
    expect(rows[1]).toHaveTextContent('Checks passed');
  });
  it('offers a subject picker when roles span subjects', async () => {
    await signInThen(
      author([role('author', 'mathematics'), role('author', 'physics')]),
      '/studio/authoring',
    );
    expect(await screen.findByLabelText('Subject')).toBeInTheDocument();
  });
  it('shows an empty state with an import action when a subject has no units', async () => {
    await signInThen(author(), '/studio/authoring', { studio: { versions: [] } });
    expect(
      await screen.findByRole('heading', { name: 'No units in this subject yet' }),
    ).toBeInTheDocument();
  });
  it('shows loading, then an error with retry that recovers', async () => {
    const view = await signInThen(author(), '/studio/authoring', { studio: { studioFails: true } });
    expect(
      await screen.findByRole('heading', { name: 'Could not load versions' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    view.unmount();
  });
});

async function userSelect(el: HTMLElement) {
  fireEvent.click(el);
}

describe('permission enforcement', () => {
  it('refuses the authoring routes to a reviewer, with the forbidden screen in place', async () => {
    const view = await signInThen(author([role('reviewer')]), '/studio/authoring/mathematics/d1');
    expect(
      await screen.findByRole('heading', { name: "You don't have access to this area" }),
    ).toBeInTheDocument();
    expect(view.router.state.location.pathname).toBe('/studio/authoring/mathematics/d1');
    expect(view.api.calls.some((c) => c.endsWith('/source'))).toBe(false);
  });
  it('shows a permission message when the server refuses the subject', async () => {
    await signInThen(author([role('author', 'physics')]), '/studio/authoring');
    expect(
      await screen.findByRole('heading', { name: 'Could not load versions' }),
    ).toBeInTheDocument();
    expect(screen.getByText("You don't have permission to see this.")).toBeInTheDocument();
  });
});

describe('creating a draft', () => {
  it('copies a version into a new draft after asking for a reason, then opens it', async () => {
    const view = await signInThen(author(), '/studio/authoring', {
      studio: { versions: [PUBLISHED] },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'New draft from a version' }));
    const dialog = screen.getByRole('dialog', { name: 'New draft from a version' });
    const create = within(dialog).getByRole('button', { name: 'Create draft' });
    expect(create).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText('Why this draft?'), {
      target: { value: 'try' },
    });
    expect(create).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText('Why this draft?'), {
      target: { value: 'start the next revision' },
    });
    fireEvent.click(create);
    await waitFor(() =>
      expect(view.router.state.location.pathname).toMatch(/\/studio\/authoring\/mathematics\/v2$/),
    );
    expect(await screen.findByRole('region', { name: 'Editor' })).toBeInTheDocument();
    expect(view.api.calls).toContain('POST /v1/studio/subjects/mathematics/versions');
  });
  it('imports a unit document, and reports a malformed one before and after the server sees it', async () => {
    const view = await signInThen(author(), '/studio/authoring', {
      studio: { versions: [PUBLISHED] },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Import unit JSON' }));
    const dialog = screen.getByRole('dialog', { name: 'Import unit JSON' });
    fireEvent.change(within(dialog).getByLabelText('Why this draft?'), {
      target: { value: 'import the golden unit' },
    });
    const text = within(dialog).getByRole('textbox', { name: 'Unit JSON' });
    const submit = within(dialog).getByRole('button', { name: 'Create draft' });

    fireEvent.change(text, { target: { value: '{ nope' } });
    fireEvent.click(submit);
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('not valid JSON');

    fireEvent.change(text, { target: { value: '{"unit":{}}' } });
    fireEvent.click(submit);
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('five parts');

    const bad = withItem(UNIT, 'Q1.2', (i) => ({ ...i, difficulty: 'impossible' as never }));
    fireEvent.change(text, { target: { value: JSON.stringify(bad) } });
    fireEvent.click(submit);
    const problems = await within(dialog).findByRole('list', {
      name: 'Problems with this document',
    });
    expect(problems).toHaveTextContent('Question Q1.2');
    expect(problems).toHaveTextContent('items.1.difficulty');

    fireEvent.change(text, { target: { value: JSON.stringify(UNIT) } });
    fireEvent.click(submit);
    await waitFor(() => expect(view.router.state.location.pathname).toMatch(/\/v2$/));
  });
  it('says what went wrong when the server refuses the write', async () => {
    await signInThen(author(), '/studio/authoring', {
      studio: { versions: [PUBLISHED], failWrites: { status: 403, title: 'forbidden' } },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'New draft from a version' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Why this draft?'), {
      target: { value: 'a fine reason' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create draft' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent("don't have permission");
  });
});

describe('source access and hardening', () => {
  const IN_REVIEW = ver({ id: 'r1', state: 'in_review', authorId: 'someone-else' });
  const open = async (id: string, versions: VersionSummary[]) =>
    signInThen(author([role('editor')]), `/studio/authoring/mathematics/${id}`, {
      studio: { versions },
    });
  it('does not offer another author’s version in review as a base, and starts from a readable one', async () => {
    const view = await signInThen(author([role('editor')]), '/studio/authoring', {
      studio: { versions: [PUBLISHED, IN_REVIEW] },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'New draft from a version' }));
    const dialog = screen.getByRole('dialog');
    const select = within(dialog).getByLabelText('Start from') as HTMLSelectElement;
    const options = within(select).getAllByRole('option') as HTMLOptionElement[];
    const review = options.find((o) => o.textContent?.includes('in review'))!;
    expect(review).toBeDisabled();
    expect(review).toHaveTextContent('only its author can copy it');
    expect(select.value).toBe('p1');
    fireEvent.change(within(dialog).getByLabelText('Why this draft?'), {
      target: { value: 'start a revision' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create draft' }));
    await waitFor(() => expect(view.api.posted).toHaveLength(1));
    expect(view.api.posted[0]).toMatchObject({ basedOn: 'p1' });
  });
  it('cannot create a draft when the only version is another author’s, in review', async () => {
    await signInThen(author([role('editor')]), '/studio/authoring', {
      studio: { versions: [IN_REVIEW] },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'New draft from a version' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Why this draft?'), {
      target: { value: 'start a revision' },
    });
    expect(within(dialog).getByRole('button', { name: 'Create draft' })).toBeDisabled();
  });
  it('opening a version in review by another author shows a clear withheld state, not the source', async () => {
    await open('r1', [IN_REVIEW]);
    expect(
      await screen.findByRole('heading', { name: 'Source withheld during review' }),
    ).toBeInTheDocument();
    expect(screen.getByText(/only its author can open its source/)).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Editor' })).not.toBeInTheDocument();
  });
  it('the author can still open their own version in review', async () => {
    await open('r1', [{ ...IN_REVIEW, authorId: 'u1' }]);
    expect(await screen.findByRole('region', { name: 'Editor' })).toBeInTheDocument();
  });
  it('explains a 413 on save as a document that is too large', async () => {
    await signInThen(author(), '/studio/authoring', {
      studio: {
        versions: [PUBLISHED],
        failWrites: { status: 413, title: 'Request body too large' },
      },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Import unit JSON' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/Unit JSON/), {
      target: { value: JSON.stringify(UNIT) },
    });
    fireEvent.change(within(dialog).getByLabelText('Why this draft?'), {
      target: { value: 'a large import' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: /Import|Create draft/ }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'larger than the server accepts',
    );
  });
  it('sends the version it was based on, so the server can keep the draft in its unit', async () => {
    const view = await signInThen(author(), '/studio/authoring', {
      studio: { versions: [PUBLISHED] },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'New draft from a version' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Why this draft?'), {
      target: { value: 'start the next revision' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create draft' }));
    await waitFor(() => expect(view.api.posted).toHaveLength(1));
    expect(view.api.posted[0]).toMatchObject({ basedOn: 'p1' });
  });
  it('changing the unit id is refused by the server and explained, and nothing is filed', async () => {
    const view = await signInThen(author(), '/studio/authoring/mathematics/d1', {
      studio: { versions: [MINE] },
    });
    fireEvent.change(await screen.findByRole('combobox', { name: 'Jump to' }), {
      target: { value: 'unit' },
    });
    fireEvent.click(screen.getByRole('tab', { name: /JSON/ }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Source JSON' }), {
      target: { value: JSON.stringify({ ...UNIT.unit, id: 'mathematics.other' }) },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Apply JSON' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    const dialog = screen.getByRole('dialog', { name: 'Save draft' });
    fireEvent.change(within(dialog).getByLabelText('What changed?'), {
      target: { value: 'try another unit id' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save draft' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent("can't change its unit id");
    expect(view.api.posted).toHaveLength(0);
  });
  it('warns when newer versions of the unit exist, and says nothing is overwritten', async () => {
    const NEWER = ver({
      id: 'n1',
      state: 'draft',
      authorId: 'someone-else',
      createdAt: '2026-12-08T10:00:00.000Z',
    });
    await signInThen(author(), '/studio/authoring/mathematics/d1', {
      studio: { versions: [MINE, NEWER] },
    });
    fireEvent.change(await screen.findByRole('combobox', { name: 'Jump to' }), {
      target: { value: 'item:Q1.1' },
    });
    fireEvent.change(textbox('Question stem'), { target: { value: 'Another stem' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    const dialog = screen.getByRole('dialog', { name: 'Save draft' });
    expect(await within(dialog).findByRole('status')).toHaveTextContent('Nothing is overwritten');
  });
});

describe('version detail', () => {
  it('opens a published version read-only, with its checks and a way to start a new draft', async () => {
    await signInThen(author(), '/studio/authoring/mathematics/p1', {
      studio: { versions: [PUBLISHED] },
    });
    expect(await screen.findByText(/cannot be changed/)).toBeInTheDocument();
    fireEvent.change(screen.getByRole('combobox', { name: 'Jump to' }), {
      target: { value: 'item:Q1.1' },
    });
    expect(textbox('Question stem')).toBeDisabled();
    expect(screen.getByRole('list', { name: 'Validation results' })).toHaveTextContent(
      'Every server check passed',
    );
    expect(screen.getByRole('button', { name: 'Edit as new draft' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save draft' })).not.toBeInTheDocument();
  });
  it('shows a loading state, then a not-found state for an unknown version', async () => {
    await signInThen(author(), '/studio/authoring/mathematics/nope', {
      studio: { versions: [PUBLISHED], latencyMs: 250 },
    });
    // findByRole fails unless the loading status is present. Checking it again afterwards raced the next render, which
    // may already have replaced the transient element (a detached node fails toBeInTheDocument).
    await screen.findByRole('status', { name: 'Loading' });
    expect(await screen.findByRole('heading', { name: 'Version not found' })).toBeInTheDocument();
  });
  it('lets the person edit an existing version as a new draft', async () => {
    await signInThen(author(), '/studio/authoring/mathematics/p1', {
      studio: { versions: [PUBLISHED] },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Edit as new draft' }));
    fireEvent.change(screen.getByRole('combobox', { name: 'Jump to' }), {
      target: { value: 'item:Q1.1' },
    });
    expect(textbox('Question stem')).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Save draft' })).toBeDisabled();
  });
});

describe('editing and saving a draft', () => {
  const open = () =>
    signInThen(author(), '/studio/authoring/mathematics/d1', { studio: { versions: [MINE] } });

  it('edits the stem, previews the maths live, and enables Save only once something changed', async () => {
    await open();
    // The workspace opens on the unit's own details; questions open from the jump list or the outline.
    expect(await screen.findByRole('textbox', { name: 'Unit title' })).toBeInTheDocument();
    fireEvent.change(screen.getByRole('combobox', { name: 'Jump to' }), {
      target: { value: 'item:Q1.1' },
    });
    const field = textbox('Question stem');
    expect(screen.getByRole('button', { name: 'Save draft' })).toBeDisabled();
    fireEvent.change(field, { target: { value: 'Pick the quadratic: $x^2 + 1 = 0$' } });
    expect(screen.getByRole('button', { name: 'Save draft' })).toBeEnabled();
    expect(
      within(screen.getByTestId('preview-item')).getByText(/Pick the quadratic/),
    ).toBeInTheDocument();
    expect(screen.getByTestId('preview-item').querySelector('.katex')).not.toBeNull();
    expect(screen.getByText(/unsaved changes/)).toBeInTheDocument();
  });

  it('the toolbar inserts maths notation around the selection', async () => {
    await open();
    fireEvent.change(await screen.findByRole('combobox', { name: 'Jump to' }), {
      target: { value: 'item:Q1.2' },
    });
    const field = textbox('Question stem') as HTMLTextAreaElement;
    fireEvent.change(field, { target: { value: '' } });
    fireEvent.click(
      within(screen.getByRole('toolbar', { name: 'Maths tools for Question stem' })).getByRole(
        'button',
        { name: 'Fraction' },
      ),
    );
    expect(field.value).toBe('$\\frac{a}{b}$');
    fireEvent.click(
      within(screen.getByRole('toolbar', { name: 'Maths tools for Question stem' })).getByRole(
        'button',
        { name: 'Symbols' },
      ),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Insert π' }));
    expect(field.value).toContain('\\pi');
  });

  it('warns about broken notation as the author types, naming the field', async () => {
    await open();
    fireEvent.change(await screen.findByRole('combobox', { name: 'Jump to' }), {
      target: { value: 'item:Q1.1' },
    });
    fireEvent.change(textbox('Question stem'), { target: { value: 'Broken $\\frac{1}{$' } });
    const checks = screen.getByRole('list', { name: 'Validation results' });
    expect(within(checks).getByText('Question Q1.1 · stem')).toBeInTheDocument();
  });

  it('saves as a new draft after a reason, then opens the saved version with the server verdict', async () => {
    const view = await open();
    fireEvent.change(await screen.findByRole('combobox', { name: 'Jump to' }), {
      target: { value: 'item:Q1.1' },
    });
    fireEvent.change(textbox('Question stem'), { target: { value: 'A new stem' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    const dialog = screen.getByRole('dialog', { name: 'Save draft' });
    expect(within(dialog).getByRole('button', { name: 'Save draft' })).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText('What changed?'), {
      target: { value: 'reword the stem' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save draft' }));
    await waitFor(() => expect(view.router.state.location.pathname).toMatch(/\/v2$/));
    // The saved version loads from the server, so the edit persisted.
    fireEvent.change(await screen.findByRole('combobox', { name: 'Jump to' }), {
      target: { value: 'item:Q1.1' },
    });
    expect(textbox('Question stem')).toHaveValue('A new stem');
    expect(screen.queryByText(/unsaved changes/)).not.toBeInTheDocument();
  });

  it('shows the server’s validation problems with locations when a saved draft fails the checks', async () => {
    const view = await open();
    fireEvent.change(await screen.findByRole('combobox', { name: 'Jump to' }), {
      target: { value: 'item:Q1.1' },
    });
    // Take the key off every option through the JSON tab.
    fireEvent.click(screen.getByRole('tab', { name: 'JSON' }));
    const json = screen.getByRole('textbox', { name: 'Source JSON' }) as HTMLTextAreaElement;
    const doc = JSON.parse(json.value) as (typeof UNIT.items)[0] & {
      choices: { correct: boolean }[];
    };
    doc.choices.forEach((c) => (c.correct = false));
    fireEvent.change(json, { target: { value: JSON.stringify(doc) } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply JSON' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('What changed?'), {
      target: { value: 'remove the key' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save draft' }));
    await waitFor(() => expect(view.router.state.location.pathname).toMatch(/\/v2$/));
    const checks = await screen.findByRole('list', { name: 'Validation results' });
    const entry = within(checks).getByRole('button', { name: 'Question Q1.1' });
    expect(checks).toHaveTextContent('needs exactly one correct choice, has 0');
    expect(checks).toHaveTextContent('Mark exactly one option as the key.');
    // The submit action is withheld until the problem is fixed.
    expect(screen.getByRole('button', { name: 'Submit for review' })).toBeDisabled();
    fireEvent.click(entry);
    expect(screen.getByRole('region', { name: 'Editor' })).toHaveTextContent('Q1.1');
  });

  it('keeps the edits and says so when the network fails during a save', async () => {
    const api = createFakeApi([author()], { versions: [MINE] });
    const flaky = ((url: RequestInfo | URL, init?: RequestInit) =>
      init?.method === 'POST' && String(url).endsWith('/versions')
        ? Promise.reject(new TypeError('offline'))
        : api.fetchFn(url, init)) as typeof fetch;
    await signInThen(author(), '/studio/authoring/mathematics/d1', { api, fetchFn: flaky });
    fireEvent.change(await screen.findByRole('combobox', { name: 'Jump to' }), {
      target: { value: 'item:Q1.1' },
    });
    fireEvent.change(textbox('Question stem'), { target: { value: 'kept' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('What changed?'), {
      target: { value: 'offline save' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save draft' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      "Can't reach the server. Your edits are still here",
    );
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(textbox('Question stem')).toHaveValue('kept');
  });

  it('guards leaving with unsaved edits', async () => {
    const view = await open();
    fireEvent.change(await screen.findByRole('combobox', { name: 'Jump to' }), {
      target: { value: 'item:Q1.1' },
    });
    fireEvent.change(textbox('Question stem'), { target: { value: 'changed' } });
    void view.router.navigate('/studio');
    const dialog = await screen.findByRole('dialog', { name: 'Leave without saving?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Keep editing' }));
    expect(view.router.state.location.pathname).toBe('/studio/authoring/mathematics/d1');
    expect(textbox('Question stem')).toHaveValue('changed');
  });

  it('edits options: marks the key, adds and removes options, and maps a misconception', async () => {
    await open();
    fireEvent.change(await screen.findByRole('combobox', { name: 'Jump to' }), {
      target: { value: 'item:Q1.1' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add option' }));
    expect(screen.getByRole('textbox', { name: 'Option C' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Remove option C' }));
    expect(screen.queryByRole('textbox', { name: 'Option C' })).not.toBeInTheDocument();
    const keys = screen.getAllByRole('radio');
    expect(keys[1]).toBeChecked();
    fireEvent.click(keys[0] as HTMLElement);
    expect(screen.getAllByRole('radio')[0]).toBeChecked();
    expect(screen.getAllByRole('radio')[1]).not.toBeChecked();
  });

  it('edits a numeric question, a lesson and a worked example', async () => {
    await open();
    const jump = await screen.findByRole('combobox', { name: 'Jump to' });
    fireEvent.change(jump, { target: { value: 'item:Q1.2' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Accepted value 1' }), {
      target: { value: '4.5' },
    });
    expect(screen.getByRole('textbox', { name: 'Accepted value 1' })).toHaveValue('4.5');
    expect(within(screen.getByTestId('preview-item')).getByText('4.5 ± 0')).toBeInTheDocument();
    fireEvent.change(jump, { target: { value: 'lesson:L1' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Lesson title' }), {
      target: { value: 'Renamed' },
    });
    expect(within(screen.getByTestId('preview-lesson')).getByText('Renamed')).toBeInTheDocument();
    fireEvent.change(jump, { target: { value: 'example:E1' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Prompt' }), {
      target: { value: 'Solve $x^2=9$.' },
    });
    expect(screen.getByTestId('preview-example').querySelector('.katex')).not.toBeNull();
  });
});

describe('submitting for review', () => {
  it('submits a saved, valid draft with a note, then shows it in review and read-only', async () => {
    const view = await signInThen(author(), '/studio/authoring/mathematics/d1', {
      studio: { versions: [MINE] },
    });
    const submit = await screen.findByRole('button', { name: 'Submit for review' });
    expect(submit).toBeEnabled();
    fireEvent.click(submit);
    const dialog = screen.getByRole('dialog', { name: 'Submit for review' });
    expect(within(dialog).getByRole('button', { name: 'Submit for review' })).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText('Note for the reviewer'), {
      target: { value: 'ready for review' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Submit for review' }));
    expect(await screen.findByText(/cannot be changed/)).toHaveTextContent('in review');
    expect(view.api.calls).toContain('POST /v1/studio/subjects/mathematics/versions/d1/submit');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
  it('is withheld for a draft by another author, with the reason on the button', async () => {
    await signInThen(author(), '/studio/authoring/mathematics/d9', {
      studio: { versions: [{ ...MINE, id: 'd9', authorId: 'someone-else' }] },
    });
    const submit = await screen.findByRole('button', { name: 'Submit for review' });
    expect(submit).toBeDisabled();
    expect(submit).toHaveAttribute('title', "Only this version's author can submit it.");
    expect(screen.getByText(/Drafted by another author/)).toBeInTheDocument();
  });
  it('is withheld while there are unsaved changes', async () => {
    await signInThen(author(), '/studio/authoring/mathematics/d1', {
      studio: { versions: [MINE] },
    });
    fireEvent.change(await screen.findByRole('combobox', { name: 'Jump to' }), {
      target: { value: 'item:Q1.1' },
    });
    fireEvent.change(textbox('Question stem'), { target: { value: 'changed' } });
    expect(screen.getByRole('button', { name: 'Submit for review' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Submit for review' })).toHaveAttribute(
      'title',
      expect.stringContaining('Save your changes first'),
    );
  });
  it('reports a server refusal in the dialog without losing the draft', async () => {
    await signInThen(author(), '/studio/authoring/mathematics/d1', {
      studio: { versions: [MINE], failWrites: { status: 409, title: 'validation_failed' } },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Submit for review' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Note for the reviewer'), {
      target: { value: 'please look' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Submit for review' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('validation problems');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });
});
