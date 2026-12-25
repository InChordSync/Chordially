import { Navigate } from 'react-router-dom';
import { useAuth } from '../auth/AuthProvider';
import { can } from '../lib/permissions';
import { StudioOverview } from './StudioOverview';

/** Finance staff read no content, so their Studio starts at pricing. */
export function StudioIndex() {
  const { state } = useAuth();
  if (state.status !== 'authenticated') return null;
  return can(state.me.assignments, 'content.read') ? (
    <StudioOverview />
  ) : (
    <Navigate to="/studio/pricing" replace />
  );
}
