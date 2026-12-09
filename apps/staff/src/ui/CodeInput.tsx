import { useRef } from 'react';
import type { ClipboardEvent, KeyboardEvent } from 'react';

const LENGTH = 6;

/** Six single-digit boxes that behave as one field: typing advances, backspace retreats, a pasted code fills all. */
export function CodeInput({
  value,
  onChange,
  invalid,
  disabled,
  autoFocus,
  describedBy,
}: {
  value: string;
  onChange: (v: string) => void;
  invalid?: boolean;
  disabled?: boolean;
  autoFocus?: boolean;
  describedBy?: string;
}) {
  const refs = useRef<(HTMLInputElement | null)[]>([]);
  const focus = (i: number) => refs.current[Math.max(0, Math.min(LENGTH - 1, i))]?.focus();
  const digits = Array.from({ length: LENGTH }, (_, i) => value[i] ?? '');

  const setAt = (i: number, raw: string) => {
    const typed = raw.replace(/\D/g, '');
    if (!typed) {
      onChange(
        digits
          .map((d, j) => (j === i ? '' : d))
          .join('')
          .slice(0, LENGTH),
      );
      return;
    }
    const next = digits.slice();
    typed
      .slice(0, LENGTH - i)
      .split('')
      .forEach((c, k) => (next[i + k] = c));
    onChange(next.join('').slice(0, LENGTH));
    focus(i + typed.length);
  };
  const onKey = (i: number, e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace' && !digits[i]) {
      e.preventDefault();
      onChange(digits.slice(0, Math.max(0, i - 1)).join(''));
      focus(i - 1);
    } else if (e.key === 'ArrowLeft') focus(i - 1);
    else if (e.key === 'ArrowRight') focus(i + 1);
  };
  const onPaste = (e: ClipboardEvent) => {
    const text = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, LENGTH);
    if (!text) return;
    e.preventDefault();
    onChange(text);
    focus(text.length);
  };

  return (
    <div className="code-input" role="group" aria-label="Verification code" onPaste={onPaste}>
      {digits.map((d, i) => (
        <input
          key={i}
          ref={(el) => void (refs.current[i] = el)}
          className="input"
          value={d}
          inputMode="numeric"
          autoComplete={i === 0 ? 'one-time-code' : 'off'}
          maxLength={LENGTH}
          aria-label={`Digit ${i + 1} of ${LENGTH}`}
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
          disabled={disabled}
          autoFocus={autoFocus && i === 0}
          onChange={(e) => setAt(i, e.target.value)}
          onKeyDown={(e) => onKey(i, e)}
          onFocus={(e) => e.target.select()}
        />
      ))}
    </div>
  );
}
