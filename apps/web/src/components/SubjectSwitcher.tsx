import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { href } from '../lib/route';
import { groupSubjects } from '../lib/subjects';
import { themeFor } from '../lib/subject-theme';
import { useApp } from '../state';
import { Icon } from '../ui/Icon';

/**
 * Where the learner is, and the way to somewhere else. A button shows the current subject; it opens a list of every
 * subject the app can open, each with its own progress. On a phone the list is a sheet from the bottom edge.
 */
export function SubjectSwitcher({
  placement,
  compact = false,
}: {
  placement: 'side' | 'top';
  /** The collapsed sidebar shows only the subject's mark. */
  compact?: boolean;
}) {
  const { subjects, subjectId, switching, switchSubject, accessOf } = useApp();
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const groups = groupSubjects(subjects);
  const current = groups.find((g) => g.subjectId === subjectId);
  const label = current?.name ?? subjectId;
  const toneOf = (id: string) =>
    themeFor(
      id,
      groups.findIndex((g) => g.subjectId === id),
    ).hue;

  const close = (restore = true) => {
    setOpen(false);
    if (restore) trigger.current?.focus();
  };

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    const onPointer = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!root.current?.contains(t) && !menu.current?.contains(t)) close(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointer);
    // Focus moves into the list, onto the subject the learner is in.
    (menu.current ?? root.current)?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPointer);
    };
  }, [open]);

  const choose = async (id: string) => {
    if (accessOf(id) === 'locked' && !groups.find((g) => g.subjectId === id)?.available) {
      close();
      window.location.hash = href.subject(id);
      return;
    }
    if (id === subjectId) return close();
    setFailed(false);
    try {
      await switchSubject(id);
      close();
      window.location.hash = href.learn();
    } catch {
      setFailed(true);
    }
  };

  const panel = (
    <>
      <div className="switcher-scrim" aria-hidden="true" />
      <div
        ref={menu}
        className={`switcher-menu ${placement}`}
        id={menuId}
        role="group"
        aria-label="Switch subject"
      >
        <p className="switcher-title">Your subjects</p>
        <ul role="none">
          {groups.map((s) => (
            <li key={s.subjectId} role="none">
              <button
                type="button"
                role="menuitemradio"
                aria-checked={s.subjectId === subjectId}
                disabled={switching || (!s.available && accessOf(s.subjectId) !== 'locked')}
                className="switcher-item"
                onClick={() => void choose(s.subjectId)}
              >
                <span className={`subj-mark tone-${toneOf(s.subjectId)}`} aria-hidden="true">
                  {s.name.slice(0, 1).toUpperCase()}
                </span>
                <span className="switcher-text">
                  <span className="switcher-name">
                    {s.name}
                    {s.demo && <span className="demo-tag">Demo</span>}
                  </span>
                  <span className="switcher-meta">
                    {s.available
                      ? `${s.units.length === 1 ? '1 unit' : `${s.units.length} units`} · ${s.lessonsDone} of ${s.lessons} lessons`
                      : accessOf(s.subjectId) === 'locked'
                        ? 'Paid subject'
                        : 'Connect once to download it'}
                  </span>
                </span>
                {s.subjectId === subjectId && <Icon name="check" size="sm" />}
              </button>
            </li>
          ))}
        </ul>
        {failed && (
          <p className="error-text" role="alert">
            That subject could not be opened. Check your connection and try again.
          </p>
        )}
        <a className="switcher-all" href={href.subjects()} onClick={() => setOpen(false)}>
          Browse all subjects <Icon name="arrow" size="sm" />
        </a>
      </div>
    </>
  );

  return (
    <div className={`switcher ${placement}${compact ? ' compact' : ''}`} ref={root}>
      <button
        ref={trigger}
        type="button"
        className="switcher-btn"
        aria-haspopup="true"
        aria-expanded={open}
        aria-controls={menuId}
        onClick={() => setOpen((o) => !o)}
      >
        <span className={`subj-mark tone-${toneOf(subjectId)}`} aria-hidden="true">
          {label.slice(0, 1).toUpperCase()}
        </span>
        <span className="switcher-text">
          <span className="switcher-kicker">Subject</span>
          <span className="switcher-name">{label}</span>
        </span>
        <Icon name="chev" size="sm" className="switcher-chev" />
        {compact && <span className="sr-only">Subject: {label}. Switch subject.</span>}
      </button>
      {open && (placement === 'top' ? createPortal(panel, document.body) : panel)}
    </div>
  );
}
