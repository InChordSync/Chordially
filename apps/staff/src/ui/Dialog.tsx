import { useEffect, useId, useRef } from 'react';
import type { ReactNode } from 'react';

/** A modal dialog on the shared scrim and dialog styles. Escape and the backdrop close it; focus moves in. */
export function Dialog({
  title,
  onClose,
  children,
  busy = false,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  busy?: boolean;
}) {
  const id = useId();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLElement>('input, textarea, select, button')?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !busy && onClose();
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      previous?.focus?.();
    };
    // Focus once on open; later renders must not steal it back.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div
      className="scrim open"
      role="presentation"
      onMouseDown={(e) => e.target === e.currentTarget && !busy && onClose()}
    >
      <div ref={ref} className="dialog" role="dialog" aria-modal="true" aria-labelledby={id}>
        <h2 id={id} className="h3">
          {title}
        </h2>
        {children}
      </div>
    </div>
  );
}
