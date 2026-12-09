import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { can, canAny } from '../lib/permissions';
import type { Permission } from '../lib/permissions';
import { ErrorState, LoadingScreen } from '../ui/States';
import { Forbidden } from '../routes/Forbidden';
import { useAuth } from './AuthProvider';

/** Anyone not signed in is sent to /sign-in and returned to where they were going afterwards. */
export function RequireAuth() {
  const { state, retry } = useAuth();
  const location = useLocation();
  if (state.status === 'loading') return <LoadingScreen />;
  if (state.status === 'error')
    return (
      <div className="state-screen">
        <ErrorState
          title="Can't reach the server"
          detail="Check your connection and try again."
          onRetry={retry}
        />
      </div>
    );
  if (state.status === 'anonymous')
    return <Navigate to="/sign-in" replace state={{ from: location.pathname + location.search }} />;
  return <Outlet />;
}

/** A password-only session cannot use Studio or Console: it is sent to complete MFA first. */
export function RequireMfa() {
  const { state } = useAuth();
  if (state.status !== 'authenticated') return null;
  if (!state.me.mfaVerified) return <Navigate to="/mfa" replace />;
  return <Outlet />;
}

/** Renders the route only for staff holding the permission (or any of several). Otherwise a 403 screen, in place. */
export function RequirePermission({ anyOf }: { anyOf: readonly Permission[] }) {
  const { state } = useAuth();
  if (state.status !== 'authenticated') return null;
  const ok =
    anyOf.length === 1
      ? can(state.me.assignments, anyOf[0] as Permission)
      : canAny(state.me.assignments, anyOf);
  return ok ? <Outlet /> : <Forbidden />;
}
