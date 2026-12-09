import type { PackItem } from '@chordially/contracts';
import { useId } from 'react';
import { Html } from './Html';

export interface ItemFeedback {
  chosenId?: string;
  correctId?: string;
}

export function ItemView({
  item,
  value,
  onChange,
  disabled,
  feedback,
}: {
  item: PackItem;
  value: string;
  onChange(v: string): void;
  disabled?: boolean;
  feedback?: ItemFeedback;
}) {
  const name = useId();
  return (
    <fieldset style={{ border: 0, padding: 0, margin: 0 }} disabled={disabled}>
      <legend>
        <Html html={item.stemHtml} />
      </legend>
      {item.responseType === 'multiple_choice' ? (
        <ul className="choices">
          {item.choices?.map((c) => {
            const state =
              feedback?.correctId === c.id ? 'correct' : feedback?.chosenId === c.id ? 'wrong' : '';
            return (
              <li key={c.id}>
                <label className={state}>
                  <input
                    type="radio"
                    name={name}
                    value={c.id}
                    checked={value === c.id}
                    onChange={() => onChange(c.id)}
                  />
                  <Html as="span" html={c.html} />
                  {state === 'correct' && <span className="sr-only"> (correct answer)</span>}
                  {state === 'wrong' && (
                    <span className="sr-only"> (your answer, not correct)</span>
                  )}
                </label>
              </li>
            );
          })}
        </ul>
      ) : (
        <p>
          <label>
            <span className="muted">Your answer (a number or fraction)</span>
            <br />
            <input
              type="text"
              inputMode="decimal"
              autoComplete="off"
              value={value}
              onChange={(e) => onChange(e.target.value)}
            />
          </label>
        </p>
      )}
    </fieldset>
  );
}
