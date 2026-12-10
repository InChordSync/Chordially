import { useState } from 'react';
import type { ReactNode } from 'react';
import { useAuth } from '../../auth/AuthProvider';
import { ApiError } from '../../lib/api';
import type { Environment, PointerRecord, ReleaseRecord, VersionSummary } from '../../lib/api';
import { publishReasons, releaseMessage } from '../../lib/messages';
import { useAsync } from '../../lib/useAsync';
import { Dialog } from '../../ui/Dialog';

/** Refusals that mean the page's picture of the releases is out of date and must be read again. */
export const isStale = (e: unknown) =>
  e instanceof ApiError &&
  e.status === 409 &&
  ['pointer_moved', 'release_withdrawn', 'state_changed', 'release_not_on_staging'].some((c) =>
    e.title.split(',').includes(c),
  );

export const shortHash = (h: string | undefined) => (h ? h.slice(0, 12) : '—');

/**
 * The shared body of every release dialog: what is about to happen, a reason for the audit log, an explicit
 * confirmation where the change reaches learners, and the server's refusal in plain words. It closes only after the
 * server confirmed the change; a refusal that means the page is stale asks the page to read everything again.
 */
function ActionForm({
  confirmLabel,
  busyLabel,
  danger = false,
  acknowledge,
  allowed = true,
  run,
  onClose,
  onStale,
  children,
}: {
  confirmLabel: string;
  busyLabel: string;
  danger?: boolean;
  /** When given, a checkbox with this text must be ticked before the change can be sent. */
  acknowledge?: string;
  allowed?: boolean;
  run: (reason: string) => Promise<void>;
  onClose: () => void;
  onStale: () => void;
  children: ReactNode;
}) {
  const [reason, setReason] = useState('');
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ready = allowed && reason.trim().length >= 5 && (!acknowledge || ack);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    try {
      await run(reason.trim());
    } catch (err) {
      setBusy(false);
      setError(releaseMessage(err));
      if (isStale(err)) onStale();
    }
  };
  return (
    <form className="stack" onSubmit={(e) => void submit(e)}>
      {children}
      <div className="field">
        <label className="label" htmlFor="release-reason">
          Reason
        </label>
        <textarea
          id="release-reason"
          className="textarea"
          rows={2}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
        <span className="hint">Recorded in the audit log. At least 5 characters.</span>
      </div>
      {acknowledge ? (
        <label className="check">
          <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} />
          <span className="small">{acknowledge}</span>
        </label>
      ) : null}
      {error ? (
        <div className="alert err" role="alert">
          {error}
        </div>
      ) : null}
      <div className="actions">
        <button type="button" className="btn" onClick={onClose} disabled={busy}>
          Cancel
        </button>
        <button
          type="submit"
          className={`btn ${danger ? 'btn-danger' : 'btn-primary'}`}
          disabled={!ready || busy}
        >
          {busy ? busyLabel : confirmLabel}
        </button>
      </div>
    </form>
  );
}

function Facts({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="facts">
      {rows.map(([k, v]) => (
        <div key={k}>
          <dt className="small t3">{k}</dt>
          <dd className="small">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

export interface DialogProps {
  subjectId: string;
  onClose: () => void;
  /** The change was confirmed by the server: say what happened, and read the releases again. */
  onDone: (message: string) => void;
  /** The server says the page is out of date: read the releases again, keep the dialog open. */
  onStale: () => void;
}

/** Publishes an approved version to staging, after showing the server's own check of whether it may be. */
export function PublishDialog({
  subjectId,
  versionId,
  onClose,
  onDone,
  onStale,
}: DialogProps & { versionId: string }) {
  const { api } = useAuth();
  const data = useAsync(() => api.publication(subjectId, versionId), `${subjectId}/${versionId}`);
  return (
    <Dialog title="Publish to staging" onClose={onClose}>
      {data.status === 'loading' ? (
        <div className="skeleton" style={{ height: '6rem' }} aria-label="Checking the version" />
      ) : data.status === 'error' ? (
        <div className="alert err" role="alert">
          {releaseMessage(data.error)}{' '}
          <button type="button" className="link-btn" onClick={data.reload}>
            Try again
          </button>
        </div>
      ) : (
        <ActionForm
          confirmLabel="Publish to staging"
          busyLabel="Publishing…"
          allowed={data.data.eligible}
          onClose={onClose}
          onStale={() => {
            onStale();
            data.reload();
          }}
          run={async (reason) => {
            const res = await api.publish(subjectId, versionId, reason);
            onDone(
              `Published ${data.data.label} as release #${res.sequence}. Staging now serves it; production is unchanged.`,
            );
          }}
        >
          <p className="small t2">
            Publishing creates a new, numbered release of this exact version and points staging at
            it. Production does not change until someone promotes the release.
          </p>
          <Facts
            rows={[
              ['Version', data.data.label],
              ['Content hash (SHA-256)', <code className="mono">{data.data.contentHash}</code>],
              ['Validation', data.data.validation.ok ? 'Passes' : 'Has problems'],
              [
                'Reviews',
                `${data.data.cleanReviews} complete of ${data.data.submittedReviews} submitted · ${data.data.openBlockingFindings} open blocking`,
              ],
              [
                'Ready for learners',
                data.data.readiness.length === 0 ? 'Yes' : `${data.data.readiness.length} problems`,
              ],
              [
                'Staging now serves',
                data.data.staging ? `Release #${data.data.staging.sequence}` : 'Nothing',
              ],
            ]}
          />
          {data.data.readiness.length ? (
            <ul className="small" aria-label="Why it is not ready for learners">
              {data.data.readiness.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          ) : null}
          {data.data.eligible ? null : (
            <div className="alert warn" role="status">
              <div>
                <b>This version cannot be published now.</b>
                <ul className="small" aria-label="Why publication is not available">
                  {publishReasons(data.data.reasons).map((r) => (
                    <li key={r}>{r}</li>
                  ))}
                </ul>
              </div>
            </div>
          )}
        </ActionForm>
      )}
    </Dialog>
  );
}

/** Moves production forward to the release staging serves. */
export function PromoteDialog({
  subjectId,
  unitId,
  staging,
  production,
  version,
  isAuthor,
  onClose,
  onDone,
  onStale,
}: DialogProps & {
  unitId: string;
  staging: ReleaseRecord;
  production: ReleaseRecord | null;
  version: VersionSummary | undefined;
  isAuthor: boolean;
}) {
  const { api } = useAuth();
  return (
    <Dialog title={`Promote #${staging.sequence} to production?`} onClose={onClose}>
      <ActionForm
        confirmLabel="Promote"
        busyLabel="Promoting…"
        acknowledge="I have checked this release on staging and it is ready for learners."
        allowed={!isAuthor}
        onClose={onClose}
        onStale={onStale}
        run={async (reason) => {
          await api.promote(subjectId, unitId, staging.id, reason, production?.id ?? null);
          onDone(
            `Promoted release #${staging.sequence} to production. Devices update the next time they are online.`,
          );
        }}
      >
        <p className="small t2">
          Production learners receive this release the next time they are online. Promotion only
          moves forward; going back later is a rollback, which creates a new release.
        </p>
        <Facts
          rows={[
            ['Staging release', `#${staging.sequence} · ${version?.label ?? staging.versionId}`],
            ['Content hash (SHA-256)', <code className="mono">{staging.contentHash ?? '—'}</code>],
            ['Production now serves', production ? `Release #${production.sequence}` : 'Nothing'],
          ]}
        />
        {isAuthor ? (
          <div className="alert warn" role="status">
            You wrote this content, so someone else has to promote it.
          </div>
        ) : null}
      </ActionForm>
    </Dialog>
  );
}

/** Restores earlier content in one environment through a new, higher-numbered release. */
export function RollbackDialog({
  subjectId,
  unitId,
  environment,
  current,
  releases,
  label,
  myVersionIds,
  onClose,
  onDone,
  onStale,
}: DialogProps & {
  unitId: string;
  environment: Environment;
  current: ReleaseRecord | null;
  releases: ReleaseRecord[];
  label: (r: ReleaseRecord) => string;
  /** Versions the caller wrote: production is never rolled back to them by their author (the server refuses it). */
  myVersionIds: Set<string>;
}) {
  const { api } = useAuth();
  const next = Math.max(0, ...releases.map((r) => r.sequence)) + 1;
  const candidates = releases
    .filter(
      (r) =>
        !r.withdrawnAt &&
        r.id !== current?.id &&
        !(current && r.contentHash === current.contentHash && r.versionId === current.versionId) &&
        (environment === 'staging' ||
          (current !== null && r.sequence < current.sequence && r.servedInProduction === true)),
    )
    .sort((a, b) => b.sequence - a.sequence);
  const [target, setTarget] = useState<string>(candidates[0]?.id ?? '');
  const chosen = candidates.find((r) => r.id === target);
  const own = environment === 'production' && !!chosen && myVersionIds.has(chosen.versionId);
  return (
    <Dialog title={`Roll back ${environment}`} onClose={onClose}>
      {candidates.length === 0 ? (
        <div className="stack">
          <p className="t2">
            {environment === 'production'
              ? 'There is no older live release that production has served to go back to. Other content reaches production by promotion from staging.'
              : 'There is no other live release to restore.'}
          </p>
          <div className="actions">
            <button type="button" className="btn" onClick={onClose}>
              Close
            </button>
          </div>
        </div>
      ) : (
        <ActionForm
          confirmLabel={`Create release #${next}`}
          busyLabel="Rolling back…"
          danger
          allowed={!!chosen && !own}
          acknowledge={`I understand ${environment} learners will receive the content of the release I chose.`}
          onClose={onClose}
          onStale={onStale}
          run={async (reason) => {
            const res = await api.rollback(
              subjectId,
              unitId,
              environment,
              target,
              reason,
              current?.id ?? null,
            );
            onDone(
              `Created release #${res.sequence}, restoring #${chosen?.sequence}. ${environment === 'production' ? 'Production' : 'Staging'} now serves it.`,
            );
          }}
        >
          <p className="small t2">
            Devices never go back to an older release number, so a rollback creates release #{next}{' '}
            with the content you choose. Earlier releases are kept exactly as they are.
          </p>
          <Facts
            rows={[
              [
                `${environment === 'production' ? 'Production' : 'Staging'} now serves`,
                current ? `Release #${current.sequence} · ${label(current)}` : 'Nothing',
              ],
            ]}
          />
          <fieldset className="stack-sm">
            <legend className="label">Restore the content of</legend>
            {candidates.map((r) => (
              <label key={r.id} className="check">
                <input
                  type="radio"
                  name="rollback-target"
                  value={r.id}
                  checked={target === r.id}
                  onChange={() => setTarget(r.id)}
                />
                <span className="small">
                  Release #{r.sequence} · {label(r)} ·{' '}
                  <code className="mono">{shortHash(r.contentHash)}</code>
                </span>
              </label>
            ))}
          </fieldset>
          {own ? (
            <div className="alert warn" role="status">
              You wrote that content, so someone else has to put it back in production.
            </div>
          ) : null}
        </ActionForm>
      )}
    </Dialog>
  );
}

/** Withdraws a published version: its releases stop being served, and environments fall back. */
export function WithdrawDialog({
  subjectId,
  version,
  liveIn,
  onClose,
  onDone,
  onStale,
}: DialogProps & { version: VersionSummary; liveIn: PointerRecord['environment'][] }) {
  const { api } = useAuth();
  return (
    <Dialog title={`Withdraw ${version.label}?`} onClose={onClose}>
      <ActionForm
        confirmLabel="Withdraw version"
        busyLabel="Withdrawing…"
        danger
        acknowledge="I understand learners will stop receiving this content."
        onClose={onClose}
        onStale={onStale}
        run={async (reason) => {
          await api.withdraw(subjectId, version.id, reason);
          onDone(
            `Withdrew ${version.label}. Its releases are kept in the history, marked withdrawn.`,
          );
        }}
      >
        <p className="small t2">
          Every release of this version stops being served. Devices drop it from their offline packs
          the next time they sync, and its files are no longer downloadable.
        </p>
        <p className="small t2">
          {liveIn.length
            ? `It is live in ${liveIn.join(' and ')}. Each falls back to the most recent earlier live content through a new release, or serves nothing if there is none.`
            : 'It is not live in any environment, so nothing learners see changes now.'}
        </p>
        <p className="small t2">
          The version and its releases stay in the history. To correct the content, the author
          continues with a new draft.
        </p>
      </ActionForm>
    </Dialog>
  );
}
