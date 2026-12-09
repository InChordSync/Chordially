import { Navigate } from 'react-router-dom';
import { useAuth } from '../auth/AuthProvider';
import { landingPath } from '../shell/nav';
import { NoAccess } from './Forbidden';

export function HomeRedirect() {
  const { state } = useAuth();
  if (state.status !== 'authenticated') return null;
  const to = landingPath(state.me.assignments);
  return to ? <Navigate to={to} replace /> : <NoAccess />;
}
