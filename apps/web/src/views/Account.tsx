import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { PASSWORD_MIN } from '@chordially/contracts';
import { Modal } from '../components/Modal';
import { ApiError } from '../lib/api';
import type { DeviceInfo, SessionInfo } from '../lib/api';
import type { MergeNote } from '../lib/account';
import { useApp } from '../state';
import { WalletAndPurchases } from './Purchase';

const when = (iso: string) => new Date(iso).toLocaleString();

/** What the learner is told when something goes wrong. Nothing here reveals whether an address has an account. */
function messageFor(error: unknown, mode: 'signin' | 'register' | 'confirm'): string {
  if (error instanceof ApiError) {
    if (error.status === 429) return 'Too many attempts. Wait a minute, then try again.';
    if (error.title === 'other_account')
      return 'Another account was signed in on this device. Sign out first; that clears its data from this device.';
    if (error.status === 400)
      return `Check the details: use a valid email and a password of at least ${PASSWORD_MIN} characters.`;
    if (mode === 'register' && error.status === 409)
      return 'This email cannot be used to create an account. If you already have one, sign in instead.';
    if (error.status === 401)
      return mode === 'signin'
        ? 'The email or password is not right.'
        : 'That password is not right.';
  }
  return 'Something went wrong. Check your connection and try again.';
}

const NOTE: Record<MergeNote, string> = {
  merged: 'Your progress on this device is now part of your account.',
  nothing_to_merge: 'You are signed in.',
  not_attached:
    'You are signed in, but the progress saved on this device as a guest could not be attached to this account.',
};

function AuthForms({ onNote }: { onNote(note: MergeNote): void }) {
  const { signIn, register } = useApp();
  const [mode, setMode] = useState<'signin' | 'register'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      onNote(await (mode === 'signin' ? signIn : register)(email, password));
      setPassword('');
    } catch (err) {
      setError(messageFor(err, mode));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card pad stack-sm" aria-labelledby="auth-h">
      <h2 id="auth-h" className="h3">
        {mode === 'signin' ? 'Sign in' : 'Create an account'}
      </h2>
      <p className="t2 small">
        {mode === 'signin'
          ? 'Sign in to get your saved progress on this device. Anything you have done here as a guest is added to it.'
          : 'An account is optional. It keeps your answers safe and lets you use another device. What you have done here as a guest comes with you.'}
      </p>
      <form onSubmit={(e) => void submit(e)} className="stack-sm" noValidate>
        <div className="field">
          <label className="label" htmlFor="acct-email">
            Email
          </label>
          <input
            id="acct-email"
            className="input"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </div>
        <div className="field">
          <label className="label" htmlFor="acct-password">
            Password
          </label>
          <input
            id="acct-password"
            className="input"
            type="password"
            autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
            required
            minLength={mode === 'register' ? PASSWORD_MIN : undefined}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            aria-describedby={mode === 'register' ? 'acct-pw-hint' : undefined}
          />
          {mode === 'register' && (
            <span id="acct-pw-hint" className="hint">
              At least {PASSWORD_MIN} characters. There is no password reset yet, so keep it
              somewhere safe.
            </span>
          )}
        </div>
        {error && (
          <p className="alert warn" role="alert">
            {error}
          </p>
        )}
        <div className="row-actions">
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? 'Please wait…' : mode === 'signin' ? 'Sign in' : 'Create account'}
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => {
              setMode(mode === 'signin' ? 'register' : 'signin');
              setError(undefined);
            }}
          >
            {mode === 'signin' ? 'Create an account instead' : 'I already have an account'}
          </button>
        </div>
      </form>
      <p className="small t3">
        As a guest you are known only by an anonymous profile on this device. An account adds your
        email address, which is used only to sign you in.
      </p>
    </section>
  );
}

/** Asks for the password again before showing or removing everything held about the learner. */
function ConfirmDialog({
  title,
  action,
  danger,
  onDone,
  onClose,
}: {
  title: string;
  action: string;
  danger?: boolean;
  onDone(password: string): Promise<void>;
  onClose(): void;
}) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const go = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      await onDone(password);
      onClose();
    } catch (err) {
      setError(messageFor(err, 'confirm'));
      setBusy(false);
    }
  };
  return (
    <Modal labelledBy="confirm-h" onClose={onClose} initialFocus={input}>
      <form onSubmit={(e) => void go(e)} className="stack-sm">
        <h2 id="confirm-h" className="h3">
          {title}
        </h2>
        <div className="field">
          <label className="label" htmlFor="confirm-password">
            Confirm with your password
          </label>
          <input
            id="confirm-password"
            ref={input}
            className="input"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </div>
        {error && (
          <p className="alert warn" role="alert">
            {error}
          </p>
        )}
        <div className="row-actions">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button
            type="submit"
            className={danger ? 'btn btn-danger' : 'btn btn-primary'}
            disabled={busy}
          >
            {action}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function Manage({ note }: { note?: MergeNote | undefined }) {
  const { auth, api, signOut, deleteAccount, pending, syncNow, online } = useApp();
  const [sessions, setSessions] = useState<SessionInfo[]>();
  const [devices, setDevices] = useState<DeviceInfo[]>();
  const [problem, setProblem] = useState<string>();
  const [dialog, setDialog] = useState<'export' | 'delete' | 'signout'>();
  const [exported, setExported] = useState(false);
  const [signOutFailed, setSignOutFailed] = useState(false);

  const load = useCallback(async () => {
    try {
      const [s, d] = await Promise.all([api.sessions(), api.devices()]);
      setSessions(s.sessions);
      setDevices(d.devices);
      setProblem(undefined);
    } catch {
      setProblem('Could not load your sessions and devices. Check your connection.');
    }
  }, [api]);
  useEffect(() => {
    void load();
  }, [load]);

  const act = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      await load();
    } catch {
      setProblem('That did not work. Try again.');
    }
  };

  const download = async (password: string) => {
    const data = await api.exportData(password);
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }),
    );
    const a = document.createElement('a');
    a.href = url;
    a.download = 'chordially-my-data.json';
    a.click();
    URL.revokeObjectURL(url);
    setExported(true);
  };

  if (auth.status !== 'account') return null;
  return (
    <div className="stack-lg">
      {note && (
        <p className="alert info" role="status">
          {NOTE[note]}
        </p>
      )}
      <section className="card pad stack-sm" aria-labelledby="me-h">
        <h2 id="me-h" className="h3">
          Signed in
        </h2>
        <p>
          <b>{auth.email}</b>
        </p>
        {!online && <p className="small t3">You are offline. Your work is saved on this device.</p>}
        <div className="row-actions">
          <button type="button" className="btn" onClick={() => setDialog('signout')}>
            Sign out
          </button>
        </div>
      </section>

      {problem && (
        <p className="alert warn" role="alert">
          {problem}
        </p>
      )}

      <section className="card pad stack-sm" aria-labelledby="sess-h">
        <h2 id="sess-h" className="h3">
          Where you are signed in
        </h2>
        <ul className="list">
          {(sessions ?? []).map((s) => (
            <li key={s.id} className="tbl-row">
              <div className="stack-sm">
                <b>{s.current ? 'This device' : (s.label ?? 'Another device')}</b>
                <p className="small t3">
                  Signed in {when(s.createdAt)} · last used {when(s.lastUsedAt)}
                </p>
              </div>
              {!s.current && (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => void act(() => api.revokeSession(s.id))}
                >
                  Sign out this session
                </button>
              )}
            </li>
          ))}
        </ul>
        {(sessions ?? []).length > 1 && (
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => void act(() => api.revokeOtherSessions())}
          >
            Sign out everywhere else
          </button>
        )}
      </section>

      <section className="card pad stack-sm" aria-labelledby="dev-h">
        <h2 id="dev-h" className="h3">
          Devices linked to your account
        </h2>
        <p className="small t3">
          Unlinking a device stops it syncing with your account. Its saved work stays on that
          device.
        </p>
        <ul className="list">
          {(devices ?? []).map((d) => (
            <li key={d.id} className="tbl-row">
              <div className="stack-sm">
                <b>Device {d.id.slice(0, 8)}</b>
                <p className="small t3">
                  Added {when(d.createdAt)}
                  {d.revokedAt ? ` · unlinked ${when(d.revokedAt)}` : ''}
                </p>
              </div>
              {!d.revokedAt && (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => void act(() => api.revokeDevice(d.id))}
                >
                  Unlink
                </button>
              )}
            </li>
          ))}
        </ul>
      </section>

      <WalletAndPurchases />

      <section className="card pad stack-sm" aria-labelledby="data-h">
        <h2 id="data-h" className="h3">
          Your data
        </h2>
        <p className="t2 small">
          Download everything held about you: your account, answers, progress and devices. Or delete
          your account, which permanently removes it and all of your answers and progress from our
          servers.
        </p>
        {exported && (
          <p className="alert info" role="status">
            Your data was downloaded.
          </p>
        )}
        <div className="row-actions">
          <button type="button" className="btn" onClick={() => setDialog('export')}>
            Download my data
          </button>
          <button type="button" className="btn btn-danger" onClick={() => setDialog('delete')}>
            Delete my account
          </button>
        </div>
      </section>

      {dialog === 'export' && (
        <ConfirmDialog
          title="Download my data"
          action="Download"
          onDone={download}
          onClose={() => setDialog(undefined)}
        />
      )}
      {dialog === 'delete' && (
        <ConfirmDialog
          title="Delete my account permanently"
          action="Delete everything"
          danger
          onDone={deleteAccount}
          onClose={() => setDialog(undefined)}
        />
      )}
      {dialog === 'signout' && (
        <Modal labelledBy="so-h" onClose={() => setDialog(undefined)}>
          <div className="stack-sm">
            <h2 id="so-h" className="h3">
              Sign out of this device?
            </h2>
            <p className="t2 small">
              Signing out removes your progress from this device. It stays safe in your account and
              returns when you sign in again.
            </p>
            {pending > 0 && (
              <p className="alert warn" role="alert">
                {pending} answer{pending === 1 ? ' has' : 's have'} not been saved to your account
                yet. Signing out waits until they are, so nothing is lost.
                {online ? (
                  <>
                    {' '}
                    <button type="button" className="btn btn-sm" onClick={() => void syncNow()}>
                      Sync now
                    </button>
                  </>
                ) : (
                  ' Reconnect to sync them.'
                )}
              </p>
            )}
            {signOutFailed && (
              <p className="alert warn" role="alert">
                Could not sign out because some answers have not synced. Try again after syncing.
              </p>
            )}
            <div className="row-actions">
              <button type="button" className="btn" onClick={() => setDialog(undefined)}>
                Stay signed in
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={pending > 0}
                onClick={() => {
                  signOut().then(
                    () => setDialog(undefined),
                    () => setSignOutFailed(true),
                  );
                }}
              >
                Sign out
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}

function Expired({ onNote }: { onNote(note: MergeNote): void }) {
  const { auth, signOut, pending } = useApp();
  if (auth.status !== 'expired') return null;
  return (
    <div className="stack-lg">
      <p className="alert warn" role="status">
        Your session ended.{' '}
        {pending > 0
          ? `${pending} answer${pending === 1 ? ' is' : 's are'} saved on this device and will sync after you sign in. `
          : ''}
        Sign in as {auth.email} to continue.
      </p>
      <AuthForms onNote={onNote} />
      {pending === 0 && (
        <section className="card pad-sm stack-sm">
          <p className="small t3">
            Using a different account? Clear this device first. Everything is already saved in the
            account it belongs to.
          </p>
          <button type="button" className="btn btn-sm" onClick={() => void signOut()}>
            Clear this device and use another account
          </button>
        </section>
      )}
    </div>
  );
}

/** Registration and sign-in are offered here, never in the way of a lesson, a practice set or an exam (AC-G-1). */
export function Account() {
  const { auth } = useApp();
  const [note, setNote] = useState<MergeNote>();
  return (
    <div className="stack-lg">
      <div className="page-head">
        <div>
          <h1>Account</h1>
          <p className="t2">
            {auth.status === 'guest'
              ? 'You are using Chordially as a guest. That is fully supported: everything works without an account.'
              : 'Your account, sessions, devices and data.'}
          </p>
        </div>
      </div>
      {auth.status === 'guest' && <AuthForms onNote={setNote} />}
      {auth.status === 'expired' && <Expired onNote={setNote} />}
      {auth.status === 'account' && <Manage note={note} />}
    </div>
  );
}
