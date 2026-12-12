import { Link, useSearchParams } from 'react-router-dom';
import { useAuth } from '../auth/AuthProvider';
import { VERSION_STATES } from '../lib/api';
import type { PointerRecord, ReleaseRecord, VersionState, VersionSummary } from '../lib/api';
import { can } from '../lib/permissions';
import { describeError } from '../lib/messages';
import { studioSubjects } from '../lib/permissions';
import { useAsync } from '../lib/useAsync';
import { EmptyState, ErrorState, LoadingRows } from '../ui/States';
import { STATE_LABEL, VersionBadge } from '../ui/VersionBadge';

/** Subject used when a role is scoped to every subject ('*'). Configurable per deployment. */
export const DEFAULT_SUBJECT = import.meta.env['VITE_DEFAULT_SUBJECT_ID'] ?? 'mathematics';
/** The subjects a role scoped to every subject ('*') reaches. Set `VITE_STUDIO_SUBJECTS` to a comma-separated list. */
export const STUDIO_SUBJECTS: string[] = (() => {
  const list = String(import.meta.env['VITE_STUDIO_SUBJECTS'] ?? '')
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);
  return list.length ? list : [DEFAULT_SUBJECT];
})();

const PIPELINE: VersionState[] = ['draft', 'in_review', 'approved', 'published'];
const PIPELINE_NOTE: Record<string, string> = {
  draft: 'being written',
  in_review: 'waiting for a second person',
  approved: 'ready to release',
  published: 'released to learners',
};
const when = (iso: string) =>
  new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' }).format(new Date(iso));
const subjectName = (id: string) => id.charAt(0).toUpperCase() + id.slice(1).replace(/-/g, ' ');

interface Loaded {
  versions: VersionSummary[];
  releases: ReleaseRecord[];
  pointers: PointerRecord[];
}

export function StudioOverview() {
  const { state, api } = useAuth();
  const [params, setParams] = useSearchParams();
  const assignments = state.status === 'authenticated' ? state.me.assignments : [];
  const subjects = studioSubjects(assignments, STUDIO_SUBJECTS);
  const requested = params.get('subject');
  const subject = requested && subjects.includes(requested) ? requested : (subjects[0] ?? '');

  const data = useAsync<Loaded>(async () => {
    const [v, r] = await Promise.all([api.versions(subject), api.releases(subject)]);
    return { versions: v.versions, releases: r.releases, pointers: r.pointers };
  }, subject);

  const counts = (versions: VersionSummary[]) =>
    Object.fromEntries(
      VERSION_STATES.map((s) => [s, versions.filter((v) => v.state === s).length]),
    );

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Overview</h1>
          <p className="t2">
            {subjectName(subject)} · where each version stands between draft and live
          </p>
        </div>
        {subjects.length > 1 ? (
          <div className="field" style={{ minWidth: '12rem' }}>
            <label className="label" htmlFor="subject">
              Subject
            </label>
            <select
              id="subject"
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

      {data.status === 'loading' ? <LoadingRows rows={5} /> : null}
      {data.status === 'error' ? (
        <div className="card">
          <ErrorState
            title="Could not load Studio"
            detail={describeError(data.error)}
            onRetry={data.reload}
          />
        </div>
      ) : null}
      {data.status === 'ready' ? (
        <Ready
          subject={subject}
          canEdit={can(assignments, 'content.edit', subject)}
          {...data.data}
          counts={counts(data.data.versions)}
        />
      ) : null}
    </>
  );
}

function Ready({
  canEdit,
  versions,
  releases,
  pointers,
  counts,
}: Loaded & { subject: string; counts: Record<string, number>; canEdit: boolean }) {
  const seq = (p: PointerRecord | undefined) =>
    releases.find((r) => r.id === p?.releaseId)?.sequence ?? null;
  const live = (env: 'staging' | 'production') => pointers.find((p) => p.environment === env);
  return (
    <div className="stack-lg">
      <div className="stats pipeline" aria-label="Versions by state">
        {PIPELINE.map((s) => (
          <div className="stat" key={s}>
            <span className="k">{STATE_LABEL[s]}</span>
            <span className="v">{counts[s]}</span>
            <span className="d">{PIPELINE_NOTE[s]}</span>
          </div>
        ))}
      </div>

      <div className="console-grid">
        <section className="card" aria-labelledby="versions-h">
          <div className="card-head">
            <h3 id="versions-h">Versions</h3>
            <span className="small t3">{versions.length} total</span>
          </div>
          {versions.length === 0 ? (
            <EmptyState icon="pen" title="No versions yet">
              A draft appears here as soon as someone with authoring access creates one.
            </EmptyState>
          ) : (
            <ul className="plain">
              {versions.map((v) => (
                <li className="ver-row" key={v.id}>
                  <div>
                    {canEdit ? (
                      <Link
                        to={`/studio/authoring/${encodeURIComponent(v.subjectId)}/${encodeURIComponent(v.id)}`}
                      >
                        <b>{v.label}</b>
                      </Link>
                    ) : (
                      <b>{v.label}</b>
                    )}
                    <div className="meta">
                      <span>{v.unitId}</span>
                      <span>Created {when(v.createdAt)}</span>
                      <span>
                        {v.validation.ok
                          ? 'Validation passed'
                          : `${v.validation.problems.length} validation problems`}
                      </span>
                    </div>
                  </div>
                  <VersionBadge state={v.state} />
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="card" aria-labelledby="live-h">
          <div className="card-head">
            <h3 id="live-h">What is live</h3>
          </div>
          {(['staging', 'production'] as const).map((env) => {
            const n = seq(live(env));
            return (
              <div className="ptr" key={env}>
                <span className="overline">{env === 'staging' ? 'Staging' : 'Production'}</span>
                {n === null ? (
                  <span className="t3">Nothing released</span>
                ) : (
                  <>
                    <span className="seq">Release #{n}</span>
                    <span className="small t3">
                      Updated {when((live(env) as PointerRecord).updatedAt)}
                    </span>
                  </>
                )}
              </div>
            );
          })}
        </section>
      </div>
    </div>
  );
}
