import { Link } from 'react-router-dom';
import { useAuth } from '../../auth/AuthProvider';
import type { ConsoleOverviewData } from '../../lib/api';
import { describeError } from '../../lib/messages';
import { useAsync } from '../../lib/useAsync';
import { visibleItems } from '../../shell/nav';
import { Icon } from '../../ui/Icon';
import { ErrorState, LoadingRows } from '../../ui/States';
import { when } from './ReasonDialog';

const BLURB: Record<string, string> = {
  '/console/staff': 'Create accounts, assign roles by subject, and disable accounts.',
  '/console/audit': 'Search every recorded action with its reason.',
  '/console/flags': 'Turn features on or off, with a reason on record.',
  '/console/content': 'Content versions and releases, including withdrawals and rollbacks.',
};

const uptime = (s: number) =>
  s >= 86_400
    ? `${Math.floor(s / 86_400)} d`
    : s >= 3600
      ? `${Math.floor(s / 3600)} h`
      : `${Math.floor(s / 60)} min`;

/** Platform overview: what is healthy, what is live and what changed recently. Read-only. */
export function ConsoleOverview() {
  const { api, state } = useAuth();
  const assignments = state.status === 'authenticated' ? state.me.assignments : [];
  const items = visibleItems('console', assignments).filter((i) => i.to !== '/console');
  const data = useAsync(() => api.consoleOverview(), 'overview');
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Overview</h1>
          <p className="t2">
            Operate the platform. Every administrative action needs a reason and is audited.
          </p>
        </div>
        <button type="button" className="btn btn-sm" onClick={data.reload}>
          Refresh
        </button>
      </div>
      {data.status === 'loading' ? <LoadingRows rows={4} /> : null}
      {data.status === 'error' ? (
        <div className="card">
          <ErrorState
            title="Could not load the overview"
            detail={describeError(data.error)}
            onRetry={data.reload}
          />
        </div>
      ) : null}
      {data.status === 'ready' ? <Ready o={data.data} /> : null}
      <div className="list boxed" style={{ marginTop: 'var(--s-6)' }}>
        {items.map((i) => (
          <Link key={i.to} className="row-item" to={i.to}>
            <span className="lead-ico">
              <Icon name={i.icon} />
            </span>
            <div>
              <b>{i.label}</b>
              <div className="small t3">{BLURB[i.to]}</div>
            </div>
            <Icon name="chev" />
          </Link>
        ))}
      </div>
    </>
  );
}

function Ready({ o }: { o: ConsoleOverviewData }) {
  const env = (name: 'staging' | 'production') => {
    const e = o.content?.[name];
    if (!e?.releaseId) return 'Nothing released';
    return `Release #${e.sequence}${e.restoresReleaseId ? ' (a rollback)' : ''}${e.withdrawn ? ', withdrawn' : ''}`;
  };
  return (
    <div className="stack-lg">
      <section aria-labelledby="health-h">
        <h2 id="health-h" className="h3">
          Health and operations
        </h2>
        <div className="stats" aria-label="Health">
          <div className="stat">
            <span className="k">API</span>
            <span className="v">
              <span className="badge ok">
                <span className="d" />
                Up
              </span>
            </span>
            <span className="d">
              Up {uptime(o.health.uptimeSeconds)} · Node {o.health.node}
            </span>
          </div>
          <div className="stat">
            <span className="k">Database</span>
            <span className="v">
              <span className={`badge ${o.health.database === 'ok' ? 'ok' : 'err'}`}>
                <span className="d" />
                {o.health.database === 'ok' ? 'Reachable' : 'Unavailable'}
              </span>
            </span>
            <span className="d">Store: {o.health.store}</span>
          </div>
          <div className="stat">
            <span className="k">Requests</span>
            <span className="v">{o.metrics.requests}</span>
            <span className="d">
              {o.metrics.serverErrors} server errors · {o.metrics.clientErrors} refused
            </span>
          </div>
          <div className="stat">
            <span className="k">Mean latency</span>
            <span className="v">
              {o.metrics.meanLatencyMs === null ? '—' : `${o.metrics.meanLatencyMs} ms`}
            </span>
            <span className="d">
              {o.metrics.under250ms === null
                ? 'No requests yet'
                : `${Math.round(o.metrics.under250ms * 100)}% under 250 ms`}
            </span>
          </div>
        </div>
        <p className="small t3">
          Environment {o.health.environment}; learners receive the {o.health.contentEnvironment}{' '}
          release. Since the API last started. Checked {when(o.generatedAt)}.
        </p>
      </section>

      <div className="console-grid">
        {o.content ? (
          <section className="card" aria-labelledby="release-h">
            <div className="card-head">
              <h3 id="release-h">Release status</h3>
              <span className="small t3">{o.content.unitId}</span>
            </div>
            <div className="card-body stack-sm">
              <div>
                <span className="overline">Production</span> <b>{env('production')}</b>
              </div>
              <div>
                <span className="overline">Staging</span> <b>{env('staging')}</b>
              </div>
              <div className="small t3">
                {o.content.releases} releases · {o.content.rollbacks} rollbacks ·{' '}
                {o.content.withdrawn} withdrawn
              </div>
            </div>
          </section>
        ) : null}
        {o.staff || o.flags ? (
          <section className="card" aria-labelledby="admin-h">
            <div className="card-head">
              <h3 id="admin-h">Access and flags</h3>
            </div>
            <div className="card-body stack-sm">
              {o.staff ? (
                <>
                  <div>
                    {o.staff.total} staff accounts, {o.staff.disabled} disabled
                  </div>
                  <div className={o.staff.withoutMfa ? 'small' : 'small t3'}>
                    {o.staff.withoutMfa} active accounts have not enrolled MFA
                  </div>
                  <div className="small t3">
                    {o.staff.expiringAssignments} role assignments expire within 7 days
                  </div>
                </>
              ) : null}
              {o.flags ? (
                <div>
                  {o.flags.enabled} of {o.flags.total} feature flags on
                </div>
              ) : null}
            </div>
          </section>
        ) : null}
      </div>

      {o.events ? (
        <section className="card" aria-labelledby="events-h">
          <div className="card-head">
            <h3 id="events-h">Recent events</h3>
            <Link to="/console/audit" className="small">
              Open the audit log
            </Link>
          </div>
          <ul className="plain">
            {o.events.map((e) => (
              <li className="ver-row" key={e.id}>
                <div>
                  <b className="mono">{e.action}</b>
                  <div className="meta">
                    <span>
                      {e.targetType} {e.targetId.slice(0, 8)}
                    </span>
                    {e.reason ? <span>“{e.reason}”</span> : null}
                  </div>
                </div>
                <span className="small t3">{when(e.at)}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
