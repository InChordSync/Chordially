import type { ReactNode } from 'react';
import { href } from '../lib/route';
import type { Route } from '../lib/route';
import { Icon, LogoMark } from '../ui/Icon';
import { SubjectSwitcher } from './SubjectSwitcher';
import type { IconName } from '../ui/icon-paths';

type NavId = 'dashboard' | 'subjects' | 'learn' | 'practise' | 'exam' | 'progress' | 'account';
const NAV: { id: NavId; label: string; icon: IconName; to: string }[] = [
  { id: 'dashboard', label: 'Home', icon: 'home', to: href.dashboard() },
  { id: 'subjects', label: 'Subjects', icon: 'compass', to: href.subjects() },
  { id: 'learn', label: 'Learn', icon: 'learn', to: href.learn() },
  { id: 'practise', label: 'Practise', icon: 'practise', to: href.practise() },
  { id: 'exam', label: 'Exam prep', icon: 'exam', to: href.exam() },
  { id: 'progress', label: 'Progress', icon: 'grid', to: href.progress() },
  { id: 'account', label: 'Account', icon: 'user', to: href.account() },
];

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

/**
 * The learner layout. Browsing screens get the sidebar (bottom bar on a phone); a task in progress (a lesson, a
 * practice session, an exam) drops it so the learner has nothing to look at but the work.
 */
export function Shell({
  route,
  focus,
  crumbs,
  children,
}: {
  route: Route;
  focus: boolean;
  crumbs: { label: string; to?: string }[];
  children: ReactNode;
}) {
  const active = navOf(route);
  if (focus)
    return (
      <div className="app sb-none" data-app="learner">
        <a className="skip-link" href="#main">
          Skip to content
        </a>
        <main id="main" tabIndex={-1} className="focus-wrap">
          {children}
        </main>
      </div>
    );
  return (
    <div className="app has-sidebar sb-full" data-app="learner">
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <aside className="sidebar" aria-label="Main">
        <div className="sb-head">
          <a className="logo" href={href.dashboard()} aria-label="Chordially home">
            <LogoMark />
            <span>Chordially</span>
          </a>
        </div>
        <SubjectSwitcher placement="side" />
        <nav aria-label="Primary" className="sb-nav">
          {NAV.map((n) => (
            <a
              key={n.id}
              className="item"
              href={n.to}
              aria-current={active === n.id ? 'page' : undefined}
            >
              <Icon name={n.icon} />
              <span>{n.label}</span>
            </a>
          ))}
        </nav>
      </aside>
      <header className="topbar">
        <a className="logo mob" href={href.dashboard()} aria-label="Chordially home">
          <LogoMark />
        </a>
        {crumbs.length > 1 && crumbs[crumbs.length - 2]?.to && (
          <a
            className="topbar-back"
            href={crumbs[crumbs.length - 2]?.to}
            aria-label={`Back to ${crumbs[crumbs.length - 2]?.label}`}
          >
            <Icon name="back" size="sm" />
            <span aria-hidden="true">{crumbs[crumbs.length - 2]?.label}</span>
          </a>
        )}
        <div className="topbar-switch">
          <SubjectSwitcher placement="top" />
        </div>
        <nav className="crumbs" aria-label="Breadcrumb">
          {crumbs.map((c, i) =>
            i === crumbs.length - 1 || !c.to ? (
              <b key={c.label} aria-current={i === crumbs.length - 1 ? 'page' : undefined}>
                {c.label}
              </b>
            ) : (
              <span key={c.label} className="crumb-pair">
                <a href={c.to}>{c.label}</a>
                <span className="sep" aria-hidden="true">
                  /
                </span>
              </span>
            ),
          )}
        </nav>
        <a
          className="avatar-link"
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
      <nav className="bottom-nav" aria-label="Primary">
        {NAV.filter((n) => n.id !== 'subjects' && n.id !== 'account').map((n) => (
          <a key={n.id} href={n.to} aria-current={active === n.id ? 'page' : undefined}>
            <Icon name={n.icon} />
            {n.label}
          </a>
        ))}
      </nav>
    </div>
  );
}
