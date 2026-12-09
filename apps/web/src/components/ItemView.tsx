import type { PackItem } from '@chordially/contracts';
import { useId } from 'react';
import { Html } from './Html';

export interface ItemFeedback {
  chosenId?: string;
  correctId?: string;
}

const LETTERS = 'ABCDEFGH';

/**
 * One question. It never learns the answer on its own: `feedback` is passed in only after the learner has
 * answered (Learn, Practise) and never during an exam.
 */
export function ItemView({
  item,
  value,
  onChange,
  disabled,
  feedback,
  label,
}: {
  item: PackItem;
  value: string;
  onChange(v: string): void;
  disabled?: boolean;
  feedback?: ItemFeedback;
  /** Names the question for assistive technology, e.g. "Question 3 of 8". */
  label?: string;
}) {
  const name = useId();
  return (
    <fieldset className="item" disabled={disabled}>
      <legend>
        {label && <span className="sr-only">{label}. </span>}
        <Html className="stem" html={item.stemHtml} />
      </legend>
      {item.responseType === 'multiple_choice' ? (
        <ul className="opt-list">
          {item.choices?.map((c, i) => {
            const state =
              feedback?.correctId === c.id ? 'right' : feedback?.chosenId === c.id ? 'wrong' : '';
            return (
              <li key={c.id}>
                <label
                  className={`opt${value === c.id && !state ? ' sel' : ''} ${state}`.trimEnd()}
                >
                  <input
                    type="radio"
                    name={name}
                    value={c.id}
                    checked={value === c.id}
                    onChange={() => onChange(c.id)}
                  />
                  <span className="k" aria-hidden="true">
                    {LETTERS[i] ?? i + 1}
                  </span>
                  <Html as="span" html={c.html} />
                  {state === 'right' && <span className="tag">Correct answer</span>}
                  {state === 'wrong' && <span className="tag">Your answer</span>}
                </label>
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="num-answer">
          <label className="label" htmlFor={`${name}-n`}>
            Your answer (a number or fraction)
          </label>
          <input
            id={`${name}-n`}
            className="input"
            type="text"
            inputMode="decimal"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            value={value}
            onChange={(e) => onChange(e.target.value)}
          />
        </div>
      )}
    </fieldset>
  );
}
