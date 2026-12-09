import type { ItemKey } from '@chordially/contracts';
import { Html } from './Html';

export function Feedback({
  correct,
  chosenId,
  answerKey,
  misconceptionLabel,
}: {
  correct: boolean;
  chosenId?: string;
  answerKey: ItemKey;
  misconceptionLabel?: string;
}) {
  const why =
    answerKey.responseType === 'multiple_choice' && chosenId
      ? answerKey.choices[chosenId]?.whyHtml
      : null;
  return (
    <div className={`feedback ${correct ? 'ok' : 'no'}`} role="status" aria-live="polite">
      <strong>{correct ? 'Correct.' : 'Not quite.'}</strong>
      {!correct && why && <Html html={why} />}
      {!correct && misconceptionLabel && <p className="muted">Common slip: {misconceptionLabel}</p>}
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
    </div>
  );
}
