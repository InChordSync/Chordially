import { useId, useMemo, useRef, useState } from 'react';
import { insertSymbol, renderMath, SYMBOLS, TOOLS } from '../lib/math';
import type { Edit } from '../lib/math';
import { Icon } from './Icon';

/** Authored text with its maths rendered. The HTML comes from KaTeX over escaped input, never from raw author HTML. */
export function MathText({ text, className }: { text: string; className?: string }) {
  const { html } = useMemo(() => renderMath(text), [text]);
  // The HTML is produced by renderMath: author text is escaped first, then KaTeX markup is added.
  return <span className={className} dangerouslySetInnerHTML={{ __html: html }} />;
}

/**
 * A text field for authored maths: the approved editor toolbar over a textarea, with the notation checked as you type.
 * Single-line mode is for options and answers; multi-line for stems, solutions and lesson bodies.
 */
export function MathField({
  label,
  value,
  onChange,
  rows = 3,
  single = false,
  disabled = false,
  hint,
  invalid = false,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  rows?: number;
  single?: boolean;
  disabled?: boolean;
  hint?: string;
  invalid?: boolean;
}) {
  const id = useId();
  const el = useRef<HTMLTextAreaElement | HTMLInputElement>(null);
  const [symbols, setSymbols] = useState(false);
  const { error } = useMemo(
    () => (value.includes('$') ? renderMath(value) : { error: null }),
    [value],
  );

  const apply = (run: (v: string, s: number, e: number) => Edit) => {
    const node = el.current;
    const start = node?.selectionStart ?? value.length;
    const end = node?.selectionEnd ?? value.length;
    const next = run(value, start, end);
    onChange(next.value);
    requestAnimationFrame(() => {
      node?.focus();
      node?.setSelectionRange(next.start, next.end);
    });
  };

  const common = {
    id,
    value,
    disabled,
    'aria-invalid': invalid || error ? true : undefined,
    'aria-describedby': error ? `${id}-err` : hint ? `${id}-hint` : undefined,
    spellCheck: false,
    onChange: (e: { target: { value: string } }) => onChange(e.target.value),
  };

  return (
    <div className="field">
      <label className="label" htmlFor={id}>
        {label}
      </label>
      <div>
        {!disabled ? (
          <div className="etoolbar" role="toolbar" aria-label={`Maths tools for ${label}`}>
            {TOOLS.map((t) => (
              <button
                key={t.id}
                type="button"
                title={t.title}
                aria-label={t.title}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => apply(t.run)}
              >
                {t.id === 'bold' || t.id === 'italic' ? (
                  <Icon name={t.id === 'bold' ? 'bold' : 'italic'} size="sm" />
                ) : (
                  t.label
                )}
              </button>
            ))}
            <span className="sepv" />
            <button
              type="button"
              aria-expanded={symbols}
              aria-label="Symbols"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => setSymbols((v) => !v)}
            >
              <Icon name="sigma" size="sm" />
              Symbols
            </button>
          </div>
        ) : null}
        {symbols && !disabled ? (
          <div className="symbol-row" role="group" aria-label="Symbols">
            {SYMBOLS.map((s) => (
              <button
                key={s}
                type="button"
                className="btn btn-ghost btn-sm"
                aria-label={`Insert ${s}`}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => apply((v, a, b) => insertSymbol(v, a, b, s))}
              >
                {s}
              </button>
            ))}
          </div>
        ) : null}
        {single ? (
          <input
            ref={el as React.RefObject<HTMLInputElement>}
            className={`input mono${disabled ? '' : ' with-toolbar'}`}
            {...common}
          />
        ) : (
          <textarea
            ref={el as React.RefObject<HTMLTextAreaElement>}
            className="textarea mono"
            rows={rows}
            {...common}
          />
        )}
      </div>
      {error ? (
        <span id={`${id}-err`} className="error-text" role="status">
          {error}
        </span>
      ) : hint ? (
        <span id={`${id}-hint`} className="hint">
          {hint}
        </span>
      ) : null}
    </div>
  );
}
