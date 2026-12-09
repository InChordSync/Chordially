import { Link } from 'react-router-dom';
import { EmptyState } from '../ui/States';

export function Forbidden() {
  return (
    <EmptyState
      icon="lock"
      title="You don't have access to this area"
      action={
        <Link className="btn btn-sm" to="/">
          Back to your workspace
        </Link>
      }
    >
      Your roles do not include this screen. Ask an administrator if you need it.
    </EmptyState>
  );
}

export function NoAccess() {
  return (
    <EmptyState icon="lock" title="No staff roles yet">
      Your account is signed in but has no active role. Ask an administrator to assign one.
    </EmptyState>
  );
}

export function NotFound() {
  return (
    <EmptyState
      icon="search"
      title="That page does not exist"
      action={
        <Link className="btn btn-sm" to="/">
          Back to your workspace
        </Link>
      }
    />
  );
}
