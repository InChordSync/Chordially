import { useEffect, useRef, useState } from 'react';
import { useAuth } from '../auth/AuthProvider';
import { ROLE_LABELS } from '../lib/permissions';
import { Icon } from '../ui/Icon';

export const initials = (email: string) =>
  (email.split('@')[0] ?? '').slice(0, 2).toUpperCase() || '··';

/** The signed-in person: who they are, which roles they hold, and sign out. */
export function AccountMenu() {
  const { state, signOut } = useAuth();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  if (state.status !== 'authenticated') return null;
  const { me } = state;
  const roles = [...new Set(me.assignments.map((a) => ROLE_LABELS[a.role] ?? a.role))];

  return (
    <div className="account" ref={root}>
      {open ? (
        <div className="menu account-menu" role="menu" aria-label="Account">
          <div className="account-who">
            <b>{me.email}</b>
            <span className="small t3">
              {roles.length ? roles.join(', ') : 'No roles assigned'}
            </span>
          </div>
          <hr className="divider" />
          <button type="button" role="menuitem" onClick={() => void signOut()}>
            <Icon name="back" size="sm" />
            Sign out
          </button>
        </div>
      ) : null}
      <button
        type="button"
        className="me"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Account: ${me.email}`}
        data-label="Account"
        onClick={() => setOpen((o) => !o)}
      >
        <span className="avatar">{initials(me.email)}</span>
        <span>{me.email}</span>
      </button>
    </div>
  );
}
