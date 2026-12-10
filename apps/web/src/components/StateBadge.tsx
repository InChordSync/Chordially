import type { MasteryState } from '@chordially/contracts';

export const STATE_LABEL: Record<MasteryState, string> = {
  not_started: 'Not started',
  learning: 'Learning',
  practising: 'Practising',
  mastered: 'Mastered',
  secure: 'Secure',
  needs_review: 'Needs review',
};

const LOOK: Record<MasteryState, 'new' | 'building' | 'secure' | 'review'> = {
  not_started: 'new',
  learning: 'building',
  practising: 'building',
  mastered: 'secure',
  secure: 'secure',
  needs_review: 'review',
};

/** State is always shown as text as well as the bars; colour is never the only signal. */
export function StateBadge({ state }: { state: MasteryState }) {
  return (
    <span className={`mastery ${LOOK[state]}`}>
      <i aria-hidden="true">
        <b />
        <b />
        <b />
      </i>
      {STATE_LABEL[state]}
    </span>
  );
}
