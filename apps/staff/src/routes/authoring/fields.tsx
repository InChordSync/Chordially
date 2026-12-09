import { useEffect, useId, useState } from 'react';
import type { ReactNode } from 'react';

export function TextField({
  label,
  value,
  onChange,
  disabled,
  hint,
  mono,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  disabled?: boolean;
  hint?: string;
  mono?: boolean;
}) {
  const id = useId();
  return (
    <div className="field">
      <label className="label" htmlFor={id}>
        {label}
      </label>
      <input
        id={id}
        className={`input${mono ? ' mono' : ''}`}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        aria-describedby={hint ? `${id}-hint` : undefined}
      />
      {hint ? (
        <span id={`${id}-hint`} className="hint">
          {hint}
        </span>
      ) : null}
    </div>
  );
}

export function SelectField({
  label,
  value,
  onChange,
  options,
  disabled,
  compact,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
  disabled?: boolean;
  compact?: boolean;
}) {
  const id = useId();
  const select = (
    <select
      id={id}
      className="select"
      value={value}
      disabled={disabled}
      aria-label={compact ? label : undefined}
      onChange={(e) => onChange(e.target.value)}
    >
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
  if (compact) return select;
  return (
    <div className="field">
      <label className="label" htmlFor={id}>
        {label}
      </label>
      {select}
    </div>
  );
}

/** A number that can be typed freely ("-", "0.") and is committed whenever it parses. */
export function NumberField({
  label,
  value,
  onChange,
  disabled,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  disabled?: boolean;
}) {
  const [text, setText] = useState(String(value));
  useEffect(() => {
    setText((t) => (Number(t) === value && t.trim() !== '' ? t : String(value)));
  }, [value]);
  const bad = text.trim() === '' || Number.isNaN(Number(text));
  return (
    <input
      className="input mono"
      inputMode="decimal"
      aria-label={label}
      aria-invalid={bad || undefined}
      value={text}
      disabled={disabled}
      onChange={(e) => {
        setText(e.target.value);
        const n = Number(e.target.value);
        if (e.target.value.trim() !== '' && !Number.isNaN(n)) onChange(n);
      }}
    />
  );
}

export function Section({
  title,
  children,
  action,
}: {
  title: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="field">
      <div className="row between">
        <span className="label">{title}</span>
        {action}
      </div>
      {children}
    </div>
  );
}
