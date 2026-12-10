import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { answerOnScreen, activeExamOf, mount, newState } from './helpers';

type User = ReturnType<typeof userEvent.setup>;

async function startExam(user: User) {
  const view = await mount(newState(), '#/exam');
  await user.click(await screen.findByRole('button', { name: 'Start mock paper' }));
  await screen.findByRole('timer');
  return view;
}
const questionsButton = () => screen.getByRole('button', { name: /^Questions \(/ });
const openPalette = async (user: User) => {
  await user.click(questionsButton());
  return screen.getByRole('dialog', { name: 'Question palette' });
};
const inside = (dialog: HTMLElement) => dialog.contains(document.activeElement);

describe('L1: the question palette is an accessible modal dialog', () => {
  it('has dialog semantics, a name, and moves focus into itself', async () => {
    const user = userEvent.setup();
    await startExam(user);
    const trigger = questionsButton();
    trigger.focus();
    const dialog = await openPalette(user);
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog).toHaveAccessibleName('Question palette');
    expect(inside(dialog)).toBe(true);
    // The rest of the page cannot be reached while it is open.
    const behind = [...document.body.children].filter((c) => !c.contains(dialog));
    expect(behind.length).toBeGreaterThan(0);
    for (const c of behind) {
      expect(c).toHaveAttribute('inert');
      expect(c).toHaveAttribute('aria-hidden', 'true');
    }
  });

  it('keeps Tab and Shift+Tab inside, and Escape closes it and returns focus to the control that opened it', async () => {
    const user = userEvent.setup();
    await startExam(user);
    questionsButton().focus();
    const dialog = await openPalette(user);
    const controls = within(dialog).getAllByRole('button');
    // Forward past the last control wraps to the first; backward past the first wraps to the last.
    controls[controls.length - 1]!.focus();
    await user.tab();
    expect(document.activeElement).toBe(controls[0]);
    await user.tab({ shift: true });
    expect(document.activeElement).toBe(controls[controls.length - 1]);
    for (let i = 0; i < controls.length + 3; i += 1) {
      await user.tab();
      expect(inside(dialog)).toBe(true);
    }
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(document.activeElement).toBe(questionsButton());
    for (const c of document.body.children) expect(c).not.toHaveAttribute('inert');
  });

  it('is navigable by keyboard: arrow keys, Home and End move between questions, Enter opens one', async () => {
    const user = userEvent.setup();
    await startExam(user);
    const dialog = await openPalette(user);
    const q = (n: number) =>
      within(dialog).getByRole('button', { name: new RegExp(`^Question ${n}:`) });
    q(1).focus();
    await user.keyboard('{ArrowRight}');
    expect(document.activeElement).toBe(q(2));
    await user.keyboard('{ArrowRight}{ArrowLeft}{ArrowLeft}');
    expect(document.activeElement).toBe(q(1));
    await user.keyboard('{End}');
    expect(document.activeElement).toBe(q(8));
    await user.keyboard('{Home}');
    expect(document.activeElement).toBe(q(1));
    q(4).focus();
    await user.keyboard('{Enter}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByText(/Question 4 of/, { selector: '.q-meta span' })).toBeInTheDocument();
  });
});

describe('L1: the submission confirmation is an accessible modal dialog', () => {
  const open = async (user: User) => {
    const trigger = screen.getAllByRole('button', { name: 'Submit exam' })[0]!;
    trigger.focus();
    await user.click(trigger);
    return { trigger, dialog: screen.getByRole('dialog', { name: 'Submit your exam?' }) };
  };

  it('is named by its heading, starts on the safe choice, and holds focus', async () => {
    const user = userEvent.setup();
    await startExam(user);
    const { dialog } = await open(user);
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog).toHaveAccessibleDescription('');
    expect(document.activeElement).toBe(
      within(dialog).getByRole('button', { name: 'Return to the exam' }),
    );
    const [submit, back] = [
      within(dialog).getByRole('button', { name: 'Submit exam' }),
      within(dialog).getByRole('button', { name: 'Return to the exam' }),
    ];
    await user.tab();
    expect(document.activeElement).toBe(submit); // wrapped from the last control to the first
    await user.tab({ shift: true });
    expect(document.activeElement).toBe(back);
    await user.tab();
    await user.tab();
    expect(inside(dialog)).toBe(true);
  });

  it('closes on Escape and returns focus to the button that opened it, with the exam still running', async () => {
    const user = userEvent.setup();
    const { store } = await startExam(user);
    const { trigger } = await open(user);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(document.activeElement).toBe(trigger);
    expect((await activeExamOf(store)).status).toBe('active');
  });

  it('cannot be left by clicking or tabbing to the page behind it', async () => {
    const user = userEvent.setup();
    await startExam(user);
    await open(user);
    expect(screen.getByRole('timer', { hidden: true }).closest('[inert]')).not.toBeNull();
    expect(screen.queryByRole('button', { name: 'Flag for review' })).not.toBeInTheDocument();
  });

  it('opened from the palette on a small screen: one dialog at a time, Escape steps back to the palette button, and submission still works', async () => {
    const user = userEvent.setup();
    const { store } = await startExam(user);
    await answerOnScreen(user, (await activeExamOf(store)).itemIds[0] as string, true);
    questionsButton().focus();
    const palette = await openPalette(user);
    await user.click(within(palette).getByRole('button', { name: 'Submit exam' }));
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    const confirm = screen.getByRole('dialog', { name: 'Submit your exam?' });
    expect(confirm).toHaveTextContent('You have answered 1 question.');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(document.activeElement).toBe(questionsButton());
    // Through to the end: palette, submit, confirm.
    await openPalette(user);
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Submit exam' }),
    );
    await user.click(
      within(screen.getByRole('dialog', { name: 'Submit your exam?' })).getByRole('button', {
        name: 'Submit exam',
      }),
    );
    expect(await screen.findByLabelText(/of 8 correct/)).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    for (const c of document.body.children) expect(c).not.toHaveAttribute('inert');
  });
});
