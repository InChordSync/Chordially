import type { ItemKey } from '@chordially/contracts';
import { Html } from './Html';
import { Icon } from '../ui/Icon';

/**
 * Explanatory feedback after an answer. The marking behind it was done on this device from the pack's keys; the
 * server re-marks every answer when it syncs and its verdict is what counts towards mastery.
 */
export function Feedback({
  correct,
  chosenId,
  answerKey,
  misconceptionLabel,
  children,
}: {
  correct: boolean;
  chosenId?: string;
  answerKey: ItemKey;
  misconceptionLabel?: string;
  children?: React.ReactNode;
}) {
  const why =
    answerKey.responseType === 'multiple_choice' && chosenId
      ? answerKey.choices[chosenId]?.whyHtml
      : null;
  return (
    <div className={`feedback ${correct ? 'good' : ''}`} role="status" aria-live="polite">
      <div className="fb-head">
        <Icon name={correct ? 'check2' : 'x'} />
        <span>{correct ? 'Correct' : 'Not quite'}</span>
      </div>
      <div className="fb-body">
        {!correct && why && (
          <div className="fb-part">
            <span className="kind">Why that one doesn’t work</span>
            <Html html={why} />
          </div>
        )}
        {!correct && misconceptionLabel && (
          <div className="fb-part">
            <span className="kind">Common slip</span>
            <p>{misconceptionLabel}</p>
          </div>
        )}
        {answerKey.solutionHtml && (
          <details>
            <summary>Worked solution</summary>
            <Html html={answerKey.solutionHtml} />
          </details>
        )}
        {answerKey.followUp && (
          <details>
            <summary>Try a similar one</summary>
            <Html html={answerKey.followUp.stemHtml} />
            <details>
              <summary>Answer</summary>
              <Html html={answerKey.followUp.answerHtml} />
            </details>
          </details>
        )}
        {children}
      </div>
    </div>
  );
}
