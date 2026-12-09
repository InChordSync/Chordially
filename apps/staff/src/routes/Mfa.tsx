import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { mfaStage, useAuth } from '../auth/AuthProvider';
import type { EnrolResponse } from '../lib/api';
import { codeMessage } from '../lib/messages';
import { CodeInput } from '../ui/CodeInput';
import { Icon } from '../ui/Icon';
import { AuthLayout, FormError } from './AuthLayout';
import { safeReturn } from './return';

const groups = (s: string) => s.replace(/(.{4})/g, '$1 ').trim();

export function Mfa() {
  const { state, beginEnrolment, confirmEnrolment, verifyMfa, signOut } = useAuth();
  const navigate = useNavigate();
  const from = safeReturn((useLocation().state as { from?: string } | null)?.from);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [enrol, setEnrol] = useState<EnrolResponse | null>(null);
  const [enrolFailed, setEnrolFailed] = useState(false);
  const started = useRef(false);
  const form = useRef<HTMLFormElement>(null);
  const stage = state.status === 'authenticated' ? mfaStage(state.me) : null;

  useEffect(() => {
    if (stage !== 'enrol_required' || started.current) return;
    started.current = true;
    beginEnrolment().then(setEnrol, () => setEnrolFailed(true));
  }, [stage, beginEnrolment]);

  if (state.status !== 'authenticated') return null;
  if (stage === 'verified') return <Navigate to={from} replace />;

  const enrolling = stage === 'enrol_required';
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await (enrolling ? confirmEnrolment(code) : verifyMfa(code));
      navigate(from, { replace: true });
    } catch (err) {
      setError(codeMessage(err));
      setCode('');
      form.current?.querySelector('input')?.focus();
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthLayout>
      <div className="stack-sm">
        <h1 style={{ fontSize: '1.75rem' }}>
          {enrolling ? 'Set up two-step verification' : 'Two-step verification'}
        </h1>
        <p className="t2">
          {enrolling
            ? 'Staff accounts need a second factor before they can open Studio or Console.'
            : 'Enter the 6-digit code from your authenticator app.'}
        </p>
      </div>

      {enrolling ? (
        <div className="stack">
          <ol className="step-list">
            <li>Open an authenticator app and add an account by entering a key.</li>
            <li>Enter this key, then type the 6-digit code the app shows.</li>
          </ol>
          {enrolFailed ? (
            <div className="alert err" role="alert">
              <Icon name="alert" />
              <p className="small">Could not start set-up. Reload the page to try again.</p>
            </div>
          ) : enrol ? (
            <div className="secret-box">
              <code aria-label="Setup key">{groups(enrol.secret)}</code>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => void navigator.clipboard?.writeText(enrol.secret)}
              >
                Copy
              </button>
            </div>
          ) : (
            <div
              className="skeleton"
              style={{ height: '3rem' }}
              role="status"
              aria-label="Preparing your key"
            />
          )}
        </div>
      ) : null}

      <form className="stack" ref={form} onSubmit={(e) => void submit(e)}>
        <CodeInput
          value={code}
          onChange={setCode}
          invalid={!!error}
          disabled={busy || (enrolling && !enrol)}
          autoFocus
          describedBy={error ? 'code-error' : undefined}
        />
        {error ? <FormError id="code-error">{error}</FormError> : null}
        <button
          className="btn btn-primary btn-block"
          type="submit"
          disabled={busy || code.length !== 6}
        >
          {busy ? 'Checking…' : enrolling ? 'Turn on verification' : 'Verify'}
        </button>
      </form>
      <p className="micro t3">Five failed attempts lock the account for 15 minutes.</p>
      <button
        type="button"
        className="btn btn-ghost btn-sm"
        style={{ width: 'fit-content' }}
        onClick={() => void signOut()}
      >
        Sign in as someone else
      </button>
    </AuthLayout>
  );
}
