import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useMatches } from 'react-router-dom';
import { useAuth } from '../auth/AuthProvider';
import { Icon, LogoMark } from '../ui/Icon';
import { AccountMenu } from './AccountMenu';
import { AREA_HOME, AREA_LABEL, areaOf, canEnter, visibleItems } from './nav';
import type { Area } from './nav';

type Mode = 'full' | 'rail';
const WIDE = '(min-width: 1280px)';

/** Wide screens get the labelled sidebar, 960 to 1279 the icon rail, below that a drawer. The person can override. */
function useSidebarMode() {
  const [wide, setWide] = useState(() => window.matchMedia(WIDE).matches);
  const [override, setOverride] = useState<Mode | null>(null);
  useEffect(() => {
    const mq = window.matchMedia(WIDE);
    const on = () => setWide(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  const mode: Mode = override ?? (wide ? 'full' : 'rail');
  return { mode, toggle: () => setOverride(mode === 'full' ? 'rail' : 'full') };
}

interface CrumbHandle {
  crumb?: string;
}

function Crumbs() {
  const crumbs = useMatches()
    .filter((m) => (m.handle as CrumbHandle | undefined)?.crumb)
    .map((m) => ({ label: (m.handle as CrumbHandle).crumb as string, to: m.pathname }));
  return (
    <nav className="crumbs" aria-label="Breadcrumb">
      {crumbs.map((c, i) =>
        i === crumbs.length - 1 ? (
          <b key={c.to} aria-current="page">
            {c.label}
          </b>
        ) : (
          <span key={c.to} className="crumb-pair">
            <Link to={c.to}>{c.label}</Link>
            <span className="sep" aria-hidden="true">
              /
            </span>
          </span>
        ),
      )}
    </nav>
  );
}

export function AppShell() {
  const { state } = useAuth();
  const location = useLocation();
  const { mode, toggle } = useSidebarMode();
  const [drawer, setDrawer] = useState(false);
  const area: Area = areaOf(location.pathname);
  const assignments = state.status === 'authenticated' ? state.me.assignments : [];
  const other: Area = area === 'studio' ? 'console' : 'studio';

  useEffect(() => setDrawer(false), [location.pathname]);
  useEffect(() => {
    if (!drawer) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setDrawer(false);
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [drawer]);

  return (
    <div className={`app has-sidebar sb-${mode}`} data-app="staff" data-area={area}>
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <aside className={`sidebar${drawer ? ' open' : ''}`} id="sidebar" aria-label="Main">
        <div className="sb-head">
          <Link className="logo" to={AREA_HOME[area]} aria-label={`Chordially ${AREA_LABEL[area]}`}>
            <LogoMark />
            <span>
              Chordially <span className="ctx">{AREA_LABEL[area]}</span>
            </span>
          </Link>
          <button
            type="button"
            className="sb-toggle"
            aria-label={mode === 'full' ? 'Collapse sidebar' : 'Expand sidebar'}
            onClick={toggle}
          >
            <Icon name="panel" size="sm" />
          </button>
        </div>
        <nav aria-label={`${AREA_LABEL[area]} navigation`} className="sb-nav">
          {visibleItems(area, assignments).map((i) => (
            <NavLink key={i.to} to={i.to} end={i.end} className="item" data-label={i.label}>
              <Icon name={i.icon} />
              <span>{i.label}</span>
            </NavLink>
          ))}
        </nav>
        <span className="spacer" />
        {canEnter(other, assignments) ? (
          <nav aria-label="Workspaces">
            <div className="overline group">Workspaces</div>
            <NavLink to={AREA_HOME[other]} className="item" data-label={AREA_LABEL[other]}>
              <Icon name={other === 'console' ? 'shield' : 'pen'} />
              <span>{AREA_LABEL[other]}</span>
            </NavLink>
          </nav>
        ) : null}
        <AccountMenu />
      </aside>
      {drawer ? (
        <div className="nav-scrim" onClick={() => setDrawer(false)} aria-hidden="true" />
      ) : null}
      <header className="topbar">
        <button
          type="button"
          className="btn btn-ghost btn-icon btn-sm menu-btn"
          aria-label="Open navigation"
          aria-expanded={drawer}
          aria-controls="sidebar"
          onClick={() => setDrawer(true)}
        >
          <Icon name="panel" />
        </button>
        <Crumbs />
        <span className="grow" />
      </header>
      <main className="content wide" id="main" tabIndex={-1}>
        <Outlet />
      </main>
    </div>
  );
}
