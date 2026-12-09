import { useState } from 'react';
import type { FormEvent } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth/AuthProvider';
import { signInMessage } from '../lib/messages';
import { Icon } from '../ui/Icon';
import { LoadingScreen } from '../ui/States';
import { AuthLayout, FormError } from './AuthLayout';
import { safeReturn } from './return';

export function SignIn() {
  const { state, signIn, sessionEnded } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const from = safeReturn((location.state as { from?: string } | null)?.from);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (state.status === 'loading') return <LoadingScreen />;
  if (state.status === 'authenticated')
    return <Navigate to={state.me.mfaVerified ? from : '/mfa'} replace />;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const me = await signIn(email.trim(), password);
      navigate(me.mfaVerified ? from : '/mfa', { replace: true, state: { from } });
    } catch (err) {
      setError(signInMessage(err));
      setPassword('');
      document.getElementById('password')?.focus();
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthLayout>
      <div className="stack-sm">
        <h1 style={{ fontSize: '1.75rem' }}>Sign in</h1>
        <p className="t2">Use your staff account.</p>
      </div>
      {sessionEnded ? (
        <div className="alert info" role="status">
          <Icon name="info" />
          <p className="small">Your session ended. Sign in again to continue.</p>
        </div>
      ) : null}
      <form className="stack" onSubmit={(e) => void submit(e)} noValidate>
        <div className="field">
          <label className="label" htmlFor="email">
            Email
          </label>
          <input
            id="email"
            className="input"
            type="email"
            autoComplete="username"
            autoFocus
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? 'signin-error' : undefined}
          />
        </div>
        <div className="field">
          <label className="label" htmlFor="password">
            Password
          </label>
          <input
            id="password"
            className="input"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? 'signin-error' : undefined}
          />
        </div>
        {error ? <FormError id="signin-error">{error}</FormError> : null}
        <button
          className="btn btn-primary btn-block"
          type="submit"
          disabled={busy || !email || !password}
        >
          {busy ? 'Signing in…' : 'Continue'}
        </button>
      </form>
      <p className="micro t3">Five failed attempts lock the account for 15 minutes.</p>
    </AuthLayout>
  );
}
