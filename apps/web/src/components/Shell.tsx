import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { href } from '../lib/route';
import type { Route } from '../lib/route';
import { Icon, Wordmark } from '../ui/Icon';
import { Crumbs } from './Crumbs';
import type { Crumb } from './Crumbs';
import { SubjectSwitcher } from './SubjectSwitcher';
import type { IconName } from '../ui/icon-paths';

type NavId = 'dashboard' | 'subjects' | 'learn' | 'practise' | 'exam' | 'progress' | 'account';
const GROUPS: {
  title: string;
  items: { id: NavId; label: string; icon: IconName; to: string }[];
}[] = [
  {
    title: 'Learn',
    items: [
      { id: 'dashboard', label: 'Home', icon: 'home', to: href.dashboard() },
      { id: 'learn', label: 'My learning', icon: 'learn', to: href.learn() },
      { id: 'subjects', label: 'Explore subjects', icon: 'compass', to: href.subjects() },
    ],
  },
  {
    title: 'Practise',
    items: [
      { id: 'practise', label: 'Practise', icon: 'practise', to: href.practise() },
      { id: 'exam', label: 'Exam prep', icon: 'exam', to: href.exam() },
    ],
  },
  {
    title: 'You',
    items: [
      { id: 'progress', label: 'Progress', icon: 'grid', to: href.progress() },
      { id: 'account', label: 'Account', icon: 'user', to: href.account() },
    ],
  },
];
const BOTTOM: NavId[] = ['dashboard', 'learn', 'subjects', 'practise', 'progress'];

export const navOf = (r: Route): NavId | undefined =>
  r.name === 'dashboard'
    ? 'dashboard'
    : r.name === 'subjects' || r.name === 'subject'
      ? 'subjects'
      : r.name === 'learn' || r.name === 'unit' || r.name === 'lesson'
        ? 'learn'
        : r.name === 'practise'
          ? 'practise'
          : r.name === 'exam'
            ? 'exam'
            : r.name === 'progress'
              ? 'progress'
              : r.name === 'account'
                ? 'account'
                : undefined;

const RAIL_KEY = 'chordially.rail';
const NARROW = '(max-width: 959px)';

function useNarrow() {
  // Where media queries are unavailable (a test DOM) the wide layout is assumed.
  const query = () =>
    typeof window.matchMedia === 'function' ? window.matchMedia(NARROW) : undefined;
  const [narrow, setNarrow] = useState(() => query()?.matches ?? false);
  useEffect(() => {
    const mq = query();
    if (!mq) return;
    const on = () => setNarrow(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return narrow;
}

/**
 * The learner layout. Browsing screens get a sidebar that collapses to a rail on a desktop and becomes a drawer on a
 * tablet or phone (with a bottom bar for the five most used places); a task in progress (a lesson, a practice session,
 * an exam) drops all of it so the learner has nothing to look at but the work.
 */
export function Shell({
  route,
  focus,
  crumbs,
  children,
}: {
  route: Route;
  focus: boolean;
  crumbs: Crumb[];
  children: ReactNode;
}) {
  const active = navOf(route);
  const narrow = useNarrow();
  const [open, setOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem(RAIL_KEY) === 'collapsed';
    } catch {
      return false;
    }
  });
  const toggle = () =>
    setCollapsed((c) => {
      try {
        localStorage.setItem(RAIL_KEY, c ? 'open' : 'collapsed');
      } catch {
        /* a preference only: nothing is lost */
      }
      return !c;
    });
  // Moving to another screen closes the drawer.
  useEffect(() => setOpen(false), [route]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  if (focus)
    return (
      <div className="shell is-focus" data-app="learner">
        <a className="skip-link" href="#main">
          Skip to content
        </a>
        <main id="main" tabIndex={-1} className="focus-wrap">
          {children}
        </main>
      </div>
    );
  const rail = collapsed && !narrow;
  return (
    <div className="shell" data-app="learner" data-rail={rail ? 'collapsed' : 'open'}>
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <aside
        className="rail"
        id="rail"
        aria-label="Main"
        data-open={open}
        {...(narrow && !open ? { inert: true } : {})}
      >
        <div className="rail-head">
          <Wordmark href={href.dashboard()} />
          {narrow ? (
            <button
              type="button"
              className="icon-btn"
              aria-label="Close menu"
              onClick={() => setOpen(false)}
            >
              <Icon name="x" />
            </button>
          ) : (
            <button
              type="button"
              className="icon-btn rail-toggle"
              aria-label={rail ? 'Expand sidebar' : 'Collapse sidebar'}
              aria-pressed={rail}
              onClick={toggle}
            >
              <Icon name="sidebar" />
            </button>
          )}
        </div>
        <SubjectSwitcher placement="side" compact={rail} />
        <nav aria-label="Primary" className="rail-nav">
          {GROUPS.map((g) => (
            <div className="rail-group" key={g.title}>
              <p className="rail-title">{g.title}</p>
              {g.items.map((n) => (
                <a
                  key={n.id}
                  className="rail-item"
                  href={n.to}
                  title={rail ? n.label : undefined}
                  aria-current={active === n.id ? 'page' : undefined}
                >
                  <Icon name={n.icon} />
                  <span>{n.label}</span>
                </a>
              ))}
            </div>
          ))}
        </nav>
      </aside>
      {narrow && open && (
        <div className="rail-scrim" aria-hidden="true" onClick={() => setOpen(false)} />
      )}
      <div className="stage">
        <header className="stagebar">
          <button
            type="button"
            className="icon-btn bar-menu"
            aria-label="Open menu"
            aria-expanded={open}
            aria-controls="rail"
            onClick={() => setOpen(true)}
          >
            <Icon name="menu" />
          </button>
          <Crumbs items={crumbs} />
          <div className="bar-switch">
            <SubjectSwitcher placement="top" />
          </div>
          <a
            className="icon-btn"
            href={href.account()}
            aria-label="Account"
            aria-current={active === 'account' ? 'page' : undefined}
          >
            <Icon name="user" />
          </a>
        </header>
        <main className="content" id="main" tabIndex={-1}>
          {children}
        </main>
      </div>
      <nav className="bottom-nav" aria-label="Primary">
        {GROUPS.flatMap((g) => g.items)
          .filter((n) => BOTTOM.includes(n.id))
          .map((n) => (
            <a key={n.id} href={n.to} aria-current={active === n.id ? 'page' : undefined}>
              <Icon name={n.icon} />
              <span>{n.id === 'learn' ? 'Learn' : n.id === 'subjects' ? 'Explore' : n.label}</span>
            </a>
          ))}
      </nav>
    </div>
  );
}
