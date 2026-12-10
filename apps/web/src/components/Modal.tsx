import { useEffect, useRef } from 'react';
import type { ReactNode, RefObject } from 'react';
import { createPortal } from 'react-dom';

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * A modal dialog with the behaviour assistive technology expects: it names itself, takes focus when it opens, keeps
 * Tab and Shift+Tab inside, closes on Escape, makes everything behind it inert, and hands focus back to the control
 * that opened it. `initialFocus` picks the control to focus first (the safe one for a destructive prompt); without it
 * the first focusable control is used.
 */
export function Modal({
  label,
  labelledBy,
  className,
  onClose,
  initialFocus,
  closable = true,
  children,
}: {
  label?: string;
  labelledBy?: string;
  className?: string;
  onClose(): void;
  initialFocus?: RefObject<HTMLElement | null>;
  closable?: boolean;
  children: ReactNode;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const host = useRef<HTMLDivElement | null>(null);
  host.current ??= document.createElement('div');
  const close = useRef(onClose);
  close.current = onClose;
  const canClose = useRef(closable);
  canClose.current = closable;

  useEffect(() => {
    const el = host.current as HTMLDivElement;
    const opener = document.activeElement as HTMLElement | null;
    document.body.appendChild(el);
    // Nothing behind the dialog can be reached by keyboard, pointer or screen reader while it is open.
    const behind = [...document.body.children].filter(
      (c) => c !== el && !['SCRIPT', 'STYLE'].includes(c.tagName),
    ) as HTMLElement[];
    const before = behind.map(
      (c) => [c.hasAttribute('inert'), c.getAttribute('aria-hidden')] as const,
    );
    behind.forEach((c) => {
      c.setAttribute('inert', '');
      c.setAttribute('aria-hidden', 'true');
    });
    const focusables = () =>
      [...(panel.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])].filter(
        (n) => !n.hasAttribute('hidden'),
      );
    (initialFocus?.current ?? focusables()[0] ?? panel.current)?.focus();

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && canClose.current) {
        e.preventDefault();
        close.current();
      } else if (e.key === 'Tab') {
        const nodes = focusables();
        if (nodes.length === 0) return e.preventDefault();
        const first = nodes[0] as HTMLElement;
        const last = nodes[nodes.length - 1] as HTMLElement;
        const active = document.activeElement;
        if (!panel.current?.contains(active)) {
          e.preventDefault();
          first.focus();
        } else if (e.shiftKey && active === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && active === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      behind.forEach((c, i) => {
        if (before[i]![0]) c.setAttribute('inert', '');
        else c.removeAttribute('inert');
        if (before[i]![1] === null) c.removeAttribute('aria-hidden');
        else c.setAttribute('aria-hidden', before[i]![1]);
      });
      el.remove();
      // Back to the control that opened the dialog, if it is still on the page.
      if (opener?.isConnected) opener.focus();
    };
    // Focus and listeners are set up once, when the dialog opens; later renders must not steal focus back.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return createPortal(
    <div className={className}>
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        aria-labelledby={labelledBy}
        tabIndex={-1}
        className="modal-panel"
      >
        {children}
      </div>
    </div>,
    host.current,
  );
}
