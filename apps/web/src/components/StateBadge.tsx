import type { MasteryState } from '@chordially/contracts';

export const STATE_LABEL: Record<MasteryState, string> = {
  not_started: 'Not started',
  learning: 'Learning',
  practising: 'Practising',
  mastered: 'Mastered',
  secure: 'Secure',
  needs_review: 'Needs review',
};

/** State is always shown as text as well as colour. */
export function StateBadge({ state }: { state: MasteryState }) {
  return <span className={`badge ${state}`}>{STATE_LABEL[state]}</span>;
}
