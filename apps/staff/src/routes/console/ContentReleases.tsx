import { Link, useSearchParams } from 'react-router-dom';
import { useAuth } from '../../auth/AuthProvider';
import type { PointerRecord, ReleaseRecord, VersionSummary } from '../../lib/api';
import { describeError } from '../../lib/messages';
import { studioSubjects } from '../../lib/permissions';
import { subjectName } from '../../lib/unit';
import { useAsync } from '../../lib/useAsync';
import { ErrorState, LoadingRows } from '../../ui/States';
import { VersionBadge } from '../../ui/VersionBadge';
import { DEFAULT_SUBJECT, STUDIO_SUBJECTS } from '../StudioOverview';
import { when } from './ReasonDialog';

/**
 * Content versions and releases, for operations: what is live where, which releases were withdrawn, and which are
 * rollbacks. Read-only here; publication, promotion, rollback and withdrawal are done in Studio Releases.
 */
export function ContentReleases() {
  const { api, state } = useAuth();
  const mine = state.status === 'authenticated' ? state.me.assignments : [];
  const [params, setParams] = useSearchParams();
  const subjects = studioSubjects(mine, STUDIO_SUBJECTS);
  const requested = params.get('subject');
  const subject =
    requested && subjects.includes(requested) ? requested : (subjects[0] ?? DEFAULT_SUBJECT);
  const data = useAsync(async () => {
    const [v, r] = await Promise.all([api.versions(subject), api.releases(subject)]);
    return { versions: v.versions, ...r };
  }, subject);
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Content releases</h1>
          <p className="t2">
            {subjectName(subject)} · versions, releases, withdrawals and rollbacks
          </p>
          <p className="small t3">
            Read-only. Publish, promote, withdraw and roll back in{' '}
            <Link to="/studio/releases">Studio Releases</Link>.
          </p>
        </div>
        {subjects.length > 1 ? (
          <div className="field" style={{ minWidth: '12rem' }}>
            <label className="label" htmlFor="release-subject">
              Subject
            </label>
            <select
              id="release-subject"
              className="select"
              value={subject}
              onChange={(e) => setParams({ subject: e.target.value })}
            >
              {subjects.map((s) => (
                <option key={s} value={s}>
                  {subjectName(s)}
                </option>
              ))}
            </select>
          </div>
        ) : null}
      </div>
      {data.status === 'loading' ? <LoadingRows rows={4} /> : null}
      {data.status === 'error' ? (
        <div className="card">
          <ErrorState
            title="Could not load releases"
            detail={describeError(data.error)}
            onRetry={data.reload}
          />
        </div>
      ) : null}
      {data.status === 'ready' ? <Ready {...data.data} /> : null}
    </>
  );
}

function Ready({
  versions,
  releases,
  pointers,
}: {
  versions: VersionSummary[];
  releases: ReleaseRecord[];
  pointers: PointerRecord[];
}) {
  const label = (id: string) => versions.find((v) => v.id === id)?.label ?? id.slice(0, 8);
  const seq = (id: string | null | undefined) => releases.find((r) => r.id === id)?.sequence;
  const liveIn = (r: ReleaseRecord) =>
    pointers.filter((p) => p.releaseId === r.id).map((p) => p.environment);
  const sorted = [...releases].sort((a, b) => b.sequence - a.sequence);
  return (
    <div className="stack-lg">
      <section aria-labelledby="rel-h">
        <h2 id="rel-h" className="h3">
          Releases
        </h2>
        <div className="table-wrap">
          <table className="t">
            <caption className="sr-only">Releases, newest first</caption>
            <thead>
              <tr>
                <th scope="col">Release</th>
                <th scope="col">Unit</th>
                <th scope="col">Version</th>
                <th scope="col">Status</th>
                <th scope="col">Created</th>
              </tr>
            </thead>
            <tbody>
              {sorted.map((r) => (
                <tr key={r.id}>
                  <td className="primary">#{r.sequence}</td>
                  <td className="small">{r.unitId}</td>
                  <td className="small">{label(r.versionId)}</td>
                  <td>
                    <span
                      className="stack-sm"
                      style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap' }}
                    >
                      {liveIn(r).map((env) => (
                        <span key={env} className="badge ok">
                          Live in {env}
                        </span>
                      ))}
                      {r.withdrawnAt ? (
                        <span className="badge err">Withdrawn {when(r.withdrawnAt)}</span>
                      ) : null}
                      {r.restoresReleaseId ? (
                        <span className="badge warn">
                          Rollback to #{seq(r.restoresReleaseId) ?? '?'}
                        </span>
                      ) : null}
                    </span>
                  </td>
                  <td className="small t3">{when(r.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <section aria-labelledby="ver-h">
        <h2 id="ver-h" className="h3">
          Versions
        </h2>
        <ul className="plain card">
          {versions.map((v) => (
            <li className="ver-row" key={v.id}>
              <div>
                <b>{v.label}</b>
                <div className="meta">
                  <span>{v.unitId}</span>
                  <span>Created {when(v.createdAt)}</span>
                </div>
              </div>
              <VersionBadge state={v.state} />
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
