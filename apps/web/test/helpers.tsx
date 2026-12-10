import { expect } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import type { ItemKey } from '@chordially/contracts';
import { App } from '../src/App';
import { LocalStore, openAppDb } from '../src/lib/db';
import { LEARNER_KEY } from '../src/lib/learner';
import type { LearnerState } from '../src/lib/learner';
import { file, keys, makeFetch } from './fake-network';
import type { FakeState } from './fake-network';

export type NetState = FakeState;
let n = 0;
export const newState = (): NetState => ({ online: true, ingested: [] });

/** Mounts the whole app on a fresh device database, at a hash route. */
export async function mount(
  state: NetState,
  hash = '#/',
  existing?: LocalStore,
): Promise<{
  store: LocalStore;
  unmount(): void;
  findByRole(...args: Parameters<typeof screen.findByRole>): Promise<HTMLElement>;
}> {
  window.location.hash = hash;
  const store = existing ?? new LocalStore(await openAppDb(`app-${(n += 1)}-${Date.now()}`));
  const view = render(<App deps={{ store, fetchFn: makeFetch(state) }} />);
  return { store, unmount: view.unmount, findByRole: (...args) => view.findByRole(...args) };
}

export const items: {
  id: string;
  objectiveId: string;
  responseType: string;
  bank: string;
  choices?: { id: string }[];
}[] = file('items').items;
export const keyOf = (id: string): ItemKey => keys.find((k) => k.itemId === id) as ItemKey;

/** The response a learner would give to get an item right, or wrong, taken from the pack's own keys. */
export function responseFor(id: string, correct: boolean): string {
  const key = keyOf(id);
  if (key.responseType === 'multiple_choice') {
    if (correct) return key.correctChoiceId;
    return (items.find((i) => i.id === id)?.choices ?? [])
      .map((c) => c.id)
      .find((c) => c !== key.correctChoiceId) as string;
  }
  const target = key.accepted[0]?.value ?? 0;
  return String(correct ? target : target + 7919);
}

/** Answers the question currently on screen (the first one if several), via the controls a learner would use. */
export async function answerOnScreen(
  user: UserEvent,
  id: string,
  correct: boolean,
  scope: HTMLElement | Document = document,
) {
  const response = responseFor(id, correct);
  const key = keyOf(id);
  if (key.responseType === 'multiple_choice') {
    const radio = (scope as ParentNode).querySelector(
      `input[type="radio"][value="${response}"]`,
    ) as HTMLElement;
    await user.click(radio);
  } else {
    const box = (scope as ParentNode).querySelector('input[type="text"]') as HTMLInputElement;
    await user.clear(box);
    await user.type(box, response);
  }
  return response;
}

/** The id of the question the learner is looking at in the active practice session. */
export async function currentPracticeItem(store: LocalStore): Promise<string> {
  let id: string | undefined;
  await waitFor(async () => {
    const learner = await store.get<LearnerState>(LEARNER_KEY);
    id = learner?.practice.find((p) => !p.finishedAt)?.currentItemId;
    expect(id).toBeTruthy();
  });
  return id as string;
}

/** The active exam as saved on the device. */
export async function activeExamOf(store: LocalStore) {
  let exam: LearnerState['exams'][number] | undefined;
  await waitFor(async () => {
    exam = (await store.get<LearnerState>(LEARNER_KEY))?.exams.find((e) => e.status === 'active');
    expect(exam).toBeTruthy();
  });
  return exam as LearnerState['exams'][number];
}

export async function ready() {
  await waitFor(() => expect(screen.queryByText(/Loading your lessons/)).not.toBeInTheDocument());
}
