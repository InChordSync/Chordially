import { useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useAuth } from '../../auth/AuthProvider';
import type {
  Environment,
  PointerMove,
  ReleaseRecord,
  ReleasesState,
  VersionSummary,
} from '../../lib/api';
import { describeError } from '../../lib/messages';
import { can, studioSubjects } from '../../lib/permissions';
import { subjectName } from '../../lib/unit';
import { useAsync } from '../../lib/useAsync';
import { EmptyState, ErrorState, LoadingRows } from '../../ui/States';
import { VersionBadge } from '../../ui/VersionBadge';
import { when } from '../console/ReasonDialog';
import { DEFAULT_SUBJECT, STUDIO_SUBJECTS } from '../StudioOverview';
import {
  PromoteDialog,
  PublishDialog,
  RollbackDialog,
  WithdrawDialog,
  shortHash,
} from './ReleaseDialogs';

type Loaded = ReleasesState & { versions: VersionSummary[] };

type Open =
  | { kind: 'publish'; versionId: string }
  | { kind: 'promote' }
  | { kind: 'rollback'; environment: Environment }
  | { kind: 'withdraw'; version: VersionSummary };

const ENV_LABEL: Record<Environment, string> = { staging: 'Staging', production: 'Production' };
const CAUSE_LABEL: Record<PointerMove['cause'], string> = {
  publish: 'Published',
  promote: 'Promoted',
  rollback: 'Rolled back',
  withdraw: 'Withdrawal fall-back',
};

/**
 * Studio release management: what staging and production serve, the versions ready to publish, the release history and
 * every pointer move. Every action is decided by the server, which re-checks it under a lock; this page shows the
 * server's state, sends what the person saw live with each change, and reads everything again after any answer.
 */
export function Releases() {
  const { api, state } = useAuth();
  const me = state.status === 'authenticated' ? state.me : null;
  const [params, setParams] = useSearchParams();
  const subjects = studioSubjects(me?.assignments ?? [], STUDIO_SUBJECTS);
  const requested = params.get('subject');
  const subject =
    requested && subjects.includes(requested) ? requested : (subjects[0] ?? DEFAULT_SUBJECT);
  const canPublish = can(me?.assignments ?? [], 'content.publish', subject);
  const [tick, setTick] = useState(0);
  const reload = () => setTick((t) => t + 1);
  const data = useAsync(async () => {
    const [v, r] = await Promise.all([api.versions(subject), api.releases(subject)]);
    return { versions: v.versions, ...r };
  }, `${subject}/${tick}`);
  // While the releases are read again after a change or a refusal, the last state the server gave stays on screen,
  // so an open dialog and its explanation are not lost; every action still sends what was shown, and is re-checked.
  const last = useRef<Loaded | null>(null);
  if (data.status === 'ready') last.current = data.data;
  const shown: Loaded | null =
    data.status === 'ready' ? data.data : data.status === 'loading' ? last.current : null;
  const [chosenUnit, setChosenUnit] = useState<string | null>(null);
  const [open, setOpen] = useState<Open | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const units = useMemo(() => {
    if (!shown) return [];
    return [
      ...new Set([
        ...shown.pointers.map((p) => p.unitId),
        ...shown.releases.map((r) => r.unitId),
        ...shown.versions.map((v) => v.unitId),
      ]),
    ].sort();
  }, [shown]);
  const unit = chosenUnit && units.includes(chosenUnit) ? chosenUnit : (units[0] ?? null);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Releases</h1>
          <p className="t2">
            {subjectName(subject)}
            {unit ? ` · ${unit}` : ''} · devices only ever move forward
          </p>
          {can(me?.assignments ?? [], 'billing.read', subject) ? (
            <p className="small">
              <Link to="/studio/pricing">Subject access &amp; pricing</Link>
            </p>
          ) : null}
        </div>
        <div
          className="row"
          style={{ gap: 'var(--s-4)', alignItems: 'flex-end', flexWrap: 'wrap' }}
        >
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
          {units.length > 1 ? (
            <div className="field">
              <label className="label" htmlFor="release-unit">
                Unit
              </label>
              <select
                id="release-unit"
                className="select"
                value={unit ?? ''}
                onChange={(e) => setChosenUnit(e.target.value)}
              >
                {units.map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
        </div>
      </div>
      {done ? (
        <div className="alert ok" role="status" style={{ marginBottom: 'var(--s-4)' }}>
          {done}
        </div>
      ) : null}
      {!shown && data.status === 'loading' ? <LoadingRows rows={4} /> : null}
      {data.status === 'error' ? (
        <div className="card">
          <ErrorState
            title="Could not load releases"
            detail={describeError(data.error)}
            onRetry={reload}
          />
        </div>
      ) : null}
      {shown && !unit ? (
        <div className="card">
          <EmptyState icon="rocket" title="No content yet">
            Releases appear here once a version has been approved and published.
          </EmptyState>
        </div>
      ) : null}
      {shown && unit ? (
        <Ready
          subjectId={subject}
          unitId={unit}
          state={shown}
          versions={shown.versions}
          meId={me?.id ?? ''}
          canPublish={canPublish}
          tick={tick}
          onOpen={(o) => {
            setDone(null);
            setOpen(o);
          }}
        />
      ) : null}
      {open && shown && unit ? (
        <Dialogs
          open={open}
          subjectId={subject}
          unitId={unit}
          state={shown}
          versions={shown.versions}
          meId={me?.id ?? ''}
          onClose={() => setOpen(null)}
          onDone={(message) => {
            setOpen(null);
            setDone(message);
            reload();
          }}
          onStale={reload}
        />
      ) : null}
    </>
  );
}

interface View {
  subjectId: string;
  unitId: string;
  state: ReleasesState;
  versions: VersionSummary[];
  meId: string;
}

function useView({ unitId, state, versions }: View) {
  const releases = state.releases.filter((r) => r.unitId === unitId);
  const byId = (id: string | null | undefined) => releases.find((r) => r.id === id) ?? null;
  const live = (env: Environment) =>
    byId(state.pointers.find((p) => p.unitId === unitId && p.environment === env)?.releaseId);
  const version = (id: string) => versions.find((v) => v.id === id);
  const label = (r: ReleaseRecord) => version(r.versionId)?.label ?? r.versionId.slice(0, 8);
  const environments = state.environments ?? { staging: true, production: true };
  return { releases, byId, live, version, label, environments };
}

function Dialogs({
  open,
  onClose,
  onDone,
  onStale,
  ...view
}: View & {
  open: Open;
  onClose: () => void;
  onDone: (m: string) => void;
  onStale: () => void;
}) {
  const v = useView(view);
  const common = { subjectId: view.subjectId, onClose, onDone, onStale };
  const mine = new Set(view.versions.filter((x) => x.authorId === view.meId).map((x) => x.id));
  if (open.kind === 'publish') return <PublishDialog {...common} versionId={open.versionId} />;
  if (open.kind === 'withdraw')
    return (
      <WithdrawDialog
        {...common}
        version={open.version}
        liveIn={(['staging', 'production'] as const).filter(
          (env) => v.live(env)?.versionId === open.version.id,
        )}
      />
    );
  if (open.kind === 'rollback')
    return (
      <RollbackDialog
        {...common}
        unitId={view.unitId}
        environment={open.environment}
        current={v.live(open.environment)}
        releases={v.releases}
        label={v.label}
        myVersionIds={mine}
      />
    );
  const staging = v.live('staging');
  if (!staging) return null;
  return (
    <PromoteDialog
      {...common}
      unitId={view.unitId}
      staging={staging}
      production={v.live('production')}
      version={v.version(staging.versionId)}
      isAuthor={mine.has(staging.versionId)}
    />
  );
}

function Ready(props: View & { canPublish: boolean; tick: number; onOpen: (o: Open) => void }) {
  const { unitId, versions, meId, canPublish, onOpen } = props;
  const v = useView(props);
  const staging = v.live('staging');
  const production = v.live('production');
  const promotable =
    canPublish &&
    v.environments.production &&
    !!staging &&
    (!production || staging.sequence > production.sequence);
  const who = (id: string | null | undefined) =>
    !id
      ? '—'
      : id === meId
        ? 'You'
        : id.startsWith('system:')
          ? 'System'
          : `Staff ${id.slice(0, 8)}`;
  const unitVersions = versions.filter((x) => x.unitId === unitId);
  const approved = unitVersions.filter((x) => x.state === 'approved');
  const published = unitVersions.filter((x) => x.state === 'published');
  const liveIn = (r: ReleaseRecord) =>
    (['staging', 'production'] as const).filter((env) => v.live(env)?.id === r.id);

  return (
    <div className="stack-lg">
      <div className="grid-2">
        <EnvCard
          environment="staging"
          release={staging}
          available={v.environments.staging}
          label={v.label}
          byId={v.byId}
          who={who}
          action={
            canPublish && v.releases.length > 1 ? (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => onOpen({ kind: 'rollback', environment: 'staging' })}
              >
                Roll back staging…
              </button>
            ) : null
          }
        />
        <EnvCard
          environment="production"
          release={production}
          available={v.environments.production}
          label={v.label}
          byId={v.byId}
          who={who}
          action={
            canPublish && v.environments.production ? (
              <span className="row" style={{ gap: 'var(--s-2)', flexWrap: 'wrap' }}>
                {promotable && staging ? (
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    onClick={() => onOpen({ kind: 'promote' })}
                  >
                    Promote #{staging.sequence}…
                  </button>
                ) : null}
                {production ? (
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => onOpen({ kind: 'rollback', environment: 'production' })}
                  >
                    Roll back production…
                  </button>
                ) : null}
              </span>
            ) : null
          }
        />
      </div>
      {!canPublish ? (
        <div className="alert info" role="status">
          You can see releases. Publishing, promotion, withdrawal and rollback need the publish
          permission for this subject.
        </div>
      ) : null}

      <section className="card" aria-labelledby="ready-h">
        <div className="card-head">
          <h2 id="ready-h" className="h3">
            Approved, ready to publish
          </h2>
        </div>
        {approved.length === 0 ? (
          <p className="small t2 card-body">
            No approved versions of this unit are waiting. Versions reach this list after a reviewer
            approves them.
          </p>
        ) : (
          <ul className="plain">
            {approved.map((x) => (
              <li className="ver-row" key={x.id}>
                <div>
                  <b>{x.label}</b>
                  <div className="meta small t3">
                    <span>
                      Content <code className="mono">{shortHash(x.contentHash)}</code>
                    </span>
                    <span>Written by {who(x.authorId)}</span>
                    <Link to={`/studio/authoring/${props.subjectId}/${x.id}`}>Open version</Link>
                  </div>
                </div>
                {canPublish ? (
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    onClick={() => onOpen({ kind: 'publish', versionId: x.id })}
                  >
                    Check and publish…
                  </button>
                ) : (
                  <VersionBadge state={x.state} />
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card" aria-labelledby="pub-h">
        <div className="card-head">
          <h2 id="pub-h" className="h3">
            Published versions
          </h2>
        </div>
        {published.length === 0 ? (
          <p className="small t2 card-body">No published versions of this unit.</p>
        ) : (
          <ul className="plain">
            {published.map((x) => {
              const where = (['staging', 'production'] as const).filter(
                (env) => v.live(env)?.versionId === x.id,
              );
              return (
                <li className="ver-row" key={x.id}>
                  <div>
                    <b>{x.label}</b>
                    <div className="meta small t3">
                      <span>{where.length ? `Live in ${where.join(' and ')}` : 'Not live'}</span>
                      <Link to={`/studio/authoring/${props.subjectId}/${x.id}`}>Open version</Link>
                    </div>
                  </div>
                  {canPublish ? (
                    <button
                      type="button"
                      className="btn btn-sm btn-danger"
                      onClick={() => onOpen({ kind: 'withdraw', version: x })}
                    >
                      Withdraw…
                    </button>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section aria-labelledby="hist-h">
        <h2 id="hist-h" className="h3">
          Release history
        </h2>
        <p className="small t3">
          Releases are never changed or reused. A rollback is a new release that restores earlier
          content.
        </p>
        {v.releases.length === 0 ? (
          <div className="card">
            <EmptyState icon="rocket" title="No releases yet">
              Publishing an approved version creates release #1 on staging.
            </EmptyState>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="t">
              <caption className="sr-only">Releases of {unitId}, newest first</caption>
              <thead>
                <tr>
                  <th scope="col">Release</th>
                  <th scope="col">Version</th>
                  <th scope="col">Content hash</th>
                  <th scope="col">Status</th>
                  <th scope="col">Created by</th>
                  <th scope="col">When</th>
                </tr>
              </thead>
              <tbody>
                {[...v.releases]
                  .sort((a, b) => b.sequence - a.sequence)
                  .map((r) => (
                    <tr key={r.id}>
                      <td className="primary num">#{r.sequence}</td>
                      <td className="small">{v.label(r)}</td>
                      <td className="small">
                        <code className="mono" title={r.contentHash}>
                          {shortHash(r.contentHash)}
                        </code>
                      </td>
                      <td>
                        <span style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap' }}>
                          {liveIn(r).map((env) => (
                            <span
                              key={env}
                              className={`badge ${env === 'production' ? 'ok' : 'info'}`}
                            >
                              {ENV_LABEL[env]}
                            </span>
                          ))}
                          {r.withdrawnAt ? (
                            <span className="badge err">Withdrawn {when(r.withdrawnAt)}</span>
                          ) : null}
                          {r.restoresReleaseId ? (
                            <span className="badge warn">
                              Restores #{v.byId(r.restoresReleaseId)?.sequence ?? '?'}
                            </span>
                          ) : null}
                          {!liveIn(r).length && !r.withdrawnAt && !r.restoresReleaseId ? (
                            <span className="badge">Superseded</span>
                          ) : null}
                        </span>
                      </td>
                      <td className="small">{who(r.createdBy)}</td>
                      <td className="small t3">{when(r.createdAt)}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <PointerHistory {...props} who={who} />
    </div>
  );
}

function EnvCard({
  environment,
  release,
  available,
  label,
  byId,
  who,
  action,
}: {
  environment: Environment;
  release: ReleaseRecord | null;
  available: boolean;
  label: (r: ReleaseRecord) => string;
  byId: (id: string | null | undefined) => ReleaseRecord | null;
  who: (id: string | null | undefined) => string;
  action: React.ReactNode;
}) {
  const prod = environment === 'production';
  return (
    <section
      className={`card env${prod && available ? ' prod' : ''}`}
      aria-label={`${ENV_LABEL[environment]} environment`}
    >
      <div className="row between">
        <span className="overline">{ENV_LABEL[environment]}</span>
        {!available ? (
          <span className="badge">Not available</span>
        ) : release ? (
          <span className={`badge ${prod ? 'ok' : 'info'}`}>{prod ? 'Live' : 'Staging'}</span>
        ) : (
          <span className="badge">Empty</span>
        )}
      </div>
      {!available ? (
        <p className="small t2">
          No production environment is configured for this deployment, so nothing can be promoted to
          it. Staging publication and rollback still work.
        </p>
      ) : release ? (
        <>
          <div className="seq">Release #{release.sequence}</div>
          <p className="small t2">
            {label(release)} · content{' '}
            <code className="mono">{shortHash(release.contentHash)}</code>
            <br />
            Created {when(release.createdAt)} by {who(release.createdBy)}
            {release.restoresReleaseId
              ? ` · restores #${byId(release.restoresReleaseId)?.sequence ?? '?'}`
              : ''}
          </p>
        </>
      ) : (
        <p className="small t2">
          Serves nothing yet: learners on {environment} receive no content for this unit.
        </p>
      )}
      {action}
    </section>
  );
}

function PointerHistory({
  subjectId,
  unitId,
  state,
  tick,
  who,
}: View & { tick: number; who: (id: string | null | undefined) => string }) {
  const { api } = useAuth();
  const data = useAsync(
    () => api.releaseHistory(subjectId, unitId),
    `${subjectId}/${unitId}/${tick}`,
  );
  const seq = (id: string | null) =>
    id ? `#${state.releases.find((r) => r.id === id)?.sequence ?? '?'}` : 'nothing';
  return (
    <section className="card" aria-labelledby="moves-h">
      <div className="card-head">
        <h2 id="moves-h" className="h3">
          Publication, promotion and rollback history
        </h2>
      </div>
      {data.status === 'loading' ? <LoadingRows rows={2} /> : null}
      {data.status === 'error' ? (
        <ErrorState
          title="Could not load the history"
          detail={describeError(data.error)}
          onRetry={data.reload}
        />
      ) : null}
      {data.status === 'ready' && data.data.moves.length === 0 ? (
        <p className="small t2 card-body">Nothing has been published for this unit yet.</p>
      ) : null}
      {data.status === 'ready' && data.data.moves.length ? (
        <ol className="plain timeline" aria-label="Environment changes, newest first">
          {data.data.moves.map((m) => (
            <li className="ev" key={m.id}>
              <span aria-hidden="true">•</span>
              <div>
                <b className="small">
                  {CAUSE_LABEL[m.cause]} · {ENV_LABEL[m.environment]} {seq(m.from)} → {seq(m.to)}
                </b>
                <div className="small t3">
                  {who(m.actorId)}
                  {m.reason ? ` · “${m.reason}”` : ''}
                </div>
              </div>
              <span className="small t3">{when(m.at)}</span>
            </li>
          ))}
        </ol>
      ) : null}
    </section>
  );
}
