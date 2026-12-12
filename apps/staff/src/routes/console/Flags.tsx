import { useState } from 'react';
import { useAuth } from '../../auth/AuthProvider';
import type { Flag } from '../../lib/api';
import { describeError } from '../../lib/messages';
import { useAsync } from '../../lib/useAsync';
import { EmptyState, ErrorState, LoadingRows } from '../../ui/States';
import { ReasonDialog, when } from './ReasonDialog';

const KEY = /^[a-z][a-z0-9_.-]{1,63}$/;
/** The flag that switches staff two-step verification off for everyone. Off, or never set, means it is required. */
const MFA_WAIVER_FLAG = 'staff.mfa.waived';

/**
 * Staff two-step verification. Switching it off also needs the server operator's permission, so the server can refuse;
 * its reason is shown in the dialog. Switching it back on is always allowed.
 */
function MfaSwitch({ waived, onSaved }: { waived: boolean; onSaved: () => void }) {
  const { api } = useAuth();
  const [open, setOpen] = useState(false);
  return (
    <section className="card" aria-labelledby="mfa-switch-title">
      <h2 id="mfa-switch-title">Staff two-step verification</h2>
      <p className="t2">
        {waived
          ? 'Switched off: any staff member can sign in with a password alone, and everyone sees a warning banner.'
          : 'Required: every staff member must enter a code from their authenticator app.'}
      </p>
      <button
        type="button"
        className={`btn btn-sm ${waived ? 'btn-primary' : ''}`}
        onClick={() => setOpen(true)}
      >
        {waived ? 'Require two-step verification' : 'Switch two-step verification off'}
      </button>
      {open ? (
        <ReasonDialog
          title={waived ? 'Require two-step verification' : 'Switch two-step verification off'}
          confirm={waived ? 'Require it' : 'Switch it off'}
          danger={!waived}
          onClose={() => setOpen(false)}
          onConfirm={async (reason) => {
            await api.setFlag(
              MFA_WAIVER_FLAG,
              !waived,
              reason,
              'Switches staff two-step verification off for everyone',
            );
            onSaved();
          }}
        >
          <p className="t2">
            {waived
              ? 'Sessions that have not completed verification lose access at once.'
              : 'Everyone, including accounts without an authenticator, can then sign in with a password alone until it is switched back on. Use this only while you must.'}
          </p>
        </ReasonDialog>
      ) : null}
    </section>
  );
}

/** Feature flags: unknown flags are off. A change is sent only with a reason and shown only once the server saved it. */
export function Flags() {
  const { api } = useAuth();
  const data = useAsync(() => api.flags(), 'flags');
  const [change, setChange] = useState<{ flag?: Flag; create?: boolean } | null>(null);
  const [key, setKey] = useState('');
  const [description, setDescription] = useState('');
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Feature flags</h1>
          <p className="t2">
            A flag that has never been set is off. Every change is audited with its reason.
          </p>
        </div>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => {
            setKey('');
            setDescription('');
            setChange({ create: true });
          }}
        >
          New flag
        </button>
      </div>
      {data.status === 'ready' ? (
        <MfaSwitch
          waived={data.data.flags.some((f) => f.key === MFA_WAIVER_FLAG && f.enabled)}
          onSaved={data.reload}
        />
      ) : null}
      {data.status === 'loading' ? <LoadingRows rows={3} /> : null}
      {data.status === 'error' ? (
        <div className="card">
          <ErrorState
            title="Could not load flags"
            detail={describeError(data.error)}
            onRetry={data.reload}
          />
        </div>
      ) : null}
      {data.status === 'ready' && data.data.flags.length === 0 ? (
        <EmptyState icon="toggle" title="No flags set">
          Every feature behind a flag is off.
        </EmptyState>
      ) : null}
      {data.status === 'ready' && data.data.flags.length > 0 ? (
        <div className="table-wrap">
          <table className="t">
            <caption className="sr-only">Feature flags</caption>
            <thead>
              <tr>
                <th scope="col">Flag</th>
                <th scope="col">State</th>
                <th scope="col">Last changed</th>
                <th scope="col">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {data.data.flags.map((f) => (
                <tr key={f.key}>
                  <td>
                    <span className="mono primary">{f.key}</span>
                    {f.description ? <div className="small t3">{f.description}</div> : null}
                  </td>
                  <td>
                    <span className={`badge ${f.enabled ? 'ok' : ''}`}>
                      {f.enabled ? 'On' : 'Off'}
                    </span>
                  </td>
                  <td className="small t3">{when(f.updatedAt)}</td>
                  <td className="r">
                    <button
                      type="button"
                      className="btn btn-sm"
                      aria-label={`${f.enabled ? 'Turn off' : 'Turn on'} ${f.key}`}
                      onClick={() => setChange({ flag: f })}
                    >
                      {f.enabled ? 'Turn off' : 'Turn on'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {change?.flag ? (
        <ReasonDialog
          title={`${change.flag.enabled ? 'Turn off' : 'Turn on'} ${change.flag.key}`}
          confirm={change.flag.enabled ? 'Turn off' : 'Turn on'}
          onClose={() => setChange(null)}
          onConfirm={async (reason) => {
            await api.setFlag(change.flag!.key, !change.flag!.enabled, reason);
            data.reload();
          }}
        >
          <p className="t2">This takes effect for everyone at once.</p>
        </ReasonDialog>
      ) : null}
      {change?.create ? (
        <ReasonDialog
          title="New flag"
          confirm="Create, turned on"
          extraValid={KEY.test(key)}
          onClose={() => setChange(null)}
          onConfirm={async (reason) => {
            await api.setFlag(key, true, reason, description.trim() || undefined);
            data.reload();
          }}
        >
          <div className="field">
            <label className="label" htmlFor="flag-key">
              Key
            </label>
            <input
              id="flag-key"
              className="input mono"
              value={key}
              onChange={(e) => setKey(e.target.value)}
              autoComplete="off"
            />
            <span className="hint">Lower case letters, digits, dot, dash or underscore.</span>
          </div>
          <div className="field">
            <label className="label" htmlFor="flag-description">
              Description (optional)
            </label>
            <input
              id="flag-description"
              className="input"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>
        </ReasonDialog>
      ) : null}
    </>
  );
}
