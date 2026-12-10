import { useState } from 'react';
import { useAuth } from '../../auth/AuthProvider';
import type { ConsoleStaff } from '../../lib/api';
import { describeError } from '../../lib/messages';
import { can, ROLE_LABELS, ROLE_PERMISSIONS } from '../../lib/permissions';
import { subjectName } from '../../lib/unit';
import { useAsync } from '../../lib/useAsync';
import { EmptyState, ErrorState, LoadingRows } from '../../ui/States';
import { ReasonDialog, when } from './ReasonDialog';

type Action =
  | { kind: 'create' }
  | { kind: 'assign'; staff: ConsoleStaff }
  | { kind: 'revoke'; staff: ConsoleStaff; assignmentId: string; label: string }
  | { kind: 'disable'; staff: ConsoleStaff };

const scopeName = (s: string) => (s === '*' ? 'All subjects' : subjectName(s));

/**
 * Staff and roles. Shows no secrets (the server sends none). Buttons appear only for what the caller may do, and the
 * server enforces the same rules: platform-wide changes need an administrator for every subject, nobody changes their
 * own roles, and the last platform administrator cannot be removed.
 */
export function StaffAdmin() {
  const { api, state } = useAuth();
  const me = state.status === 'authenticated' ? state.me : undefined;
  const mine = me?.assignments ?? [];
  const global = can(mine, 'staff.manage', '*') && mine.some((a) => a.subjectId === '*');
  const data = useAsync(() => api.staff(), 'staff');
  const [action, setAction] = useState<Action | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const done = (message: string) => {
    setNotice(message);
    data.reload();
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Staff and roles</h1>
          <p className="t2">Roles are granted per subject. Each change needs a reason.</p>
        </div>
        {global ? (
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => setAction({ kind: 'create' })}
          >
            New staff account
          </button>
        ) : null}
      </div>
      {notice ? (
        <div className="alert ok" role="status">
          {notice}
        </div>
      ) : null}
      {data.status === 'loading' ? <LoadingRows rows={4} /> : null}
      {data.status === 'error' ? (
        <div className="card">
          <ErrorState
            title="Could not load staff"
            detail={describeError(data.error)}
            onRetry={data.reload}
          />
        </div>
      ) : null}
      {data.status === 'ready' && data.data.staff.length === 0 ? (
        <EmptyState icon="users" title="No staff accounts" />
      ) : null}
      {data.status === 'ready' && data.data.staff.length > 0 ? (
        <div className="table-wrap">
          <table className="t">
            <caption className="sr-only">Staff accounts and their roles</caption>
            <thead>
              <tr>
                <th scope="col">Account</th>
                <th scope="col">MFA</th>
                <th scope="col">Roles</th>
                <th scope="col">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {data.data.staff.map((s) => {
                const self = s.id === me?.id;
                return (
                  <tr key={s.id}>
                    <td className="primary">
                      {s.email}
                      {self ? <span className="small t3"> (you)</span> : null}
                      {s.disabled ? (
                        <span className="badge err" style={{ marginLeft: 8 }}>
                          Disabled
                        </span>
                      ) : null}
                    </td>
                    <td>
                      <span className={`badge ${s.mfaEnrolled ? 'ok' : 'warn'}`}>
                        {s.mfaEnrolled ? 'Enrolled' : 'Not enrolled'}
                      </span>
                    </td>
                    <td>
                      <ul className="plain stack-sm">
                        {s.assignments.length === 0 ? <li className="t3">No roles</li> : null}
                        {s.assignments.map((a) => {
                          const label = `${ROLE_LABELS[a.role] ?? a.role} · ${scopeName(a.subjectId)}`;
                          return (
                            <li key={a.id}>
                              <span className="chip">{label}</span>
                              {a.expiresAt ? (
                                <span className="small t3"> until {when(a.expiresAt)}</span>
                              ) : null}
                              {!self ? (
                                <button
                                  type="button"
                                  className="link-btn small"
                                  style={{ marginLeft: 8 }}
                                  aria-label={`Revoke ${label} from ${s.email}`}
                                  onClick={() =>
                                    setAction({
                                      kind: 'revoke',
                                      staff: s,
                                      assignmentId: a.id,
                                      label,
                                    })
                                  }
                                >
                                  Revoke
                                </button>
                              ) : null}
                            </li>
                          );
                        })}
                      </ul>
                    </td>
                    <td className="r nowrap">
                      {!self && !s.disabled ? (
                        <>
                          <button
                            type="button"
                            className="btn btn-sm"
                            aria-label={`Assign a role to ${s.email}`}
                            onClick={() => setAction({ kind: 'assign', staff: s })}
                          >
                            Assign role
                          </button>{' '}
                          {global ? (
                            <button
                              type="button"
                              className="btn btn-sm btn-danger"
                              aria-label={`Disable ${s.email}`}
                              onClick={() => setAction({ kind: 'disable', staff: s })}
                            >
                              Disable
                            </button>
                          ) : null}
                        </>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}

      {action?.kind === 'create' ? (
        <CreateStaff
          onClose={() => setAction(null)}
          onDone={(email) => done(`Created ${email}. They enrol MFA at first sign-in.`)}
        />
      ) : null}
      {action?.kind === 'assign' ? (
        <AssignRole
          staff={action.staff}
          subjects={[
            ...new Set(
              mine
                .filter((a) => (ROLE_PERMISSIONS[a.role] ?? []).includes('staff.manage'))
                .map((a) => a.subjectId),
            ),
          ]}
          onClose={() => setAction(null)}
          onDone={() => done(`Role assigned to ${action.staff.email}.`)}
        />
      ) : null}
      {action?.kind === 'revoke' ? (
        <ReasonDialog
          title="Revoke role"
          confirm="Revoke role"
          danger
          onClose={() => setAction(null)}
          onConfirm={async (reason) => {
            await api.revokeAssignment(action.assignmentId, reason);
            done(`Revoked ${action.label} from ${action.staff.email}.`);
          }}
        >
          <p className="t2">
            {action.staff.email} loses <b>{action.label}</b> immediately, including in sessions that
            are open now.
          </p>
        </ReasonDialog>
      ) : null}
      {action?.kind === 'disable' ? (
        <ReasonDialog
          title="Disable account"
          confirm="Disable account"
          danger
          onClose={() => setAction(null)}
          onConfirm={async (reason) => {
            await api.disableStaff(action.staff.id, reason);
            done(`Disabled ${action.staff.email}. Their sessions have ended.`);
          }}
        >
          <p className="t2">
            {action.staff.email} is signed out everywhere and can no longer sign in. Their past
            actions stay in the audit log. There is no undo in the Console.
          </p>
        </ReasonDialog>
      ) : null}
    </>
  );
}

function CreateStaff({
  onClose,
  onDone,
}: {
  onClose: () => void;
  onDone: (email: string) => void;
}) {
  const { api } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const valid = /.+@.+\..+/.test(email) && password.length >= 12;
  return (
    <ReasonDialog
      title="New staff account"
      confirm="Create account"
      extraValid={valid}
      onClose={onClose}
      onConfirm={async (reason) => {
        await api.createStaff(email.trim(), password, reason);
        onDone(email.trim());
      }}
    >
      <div className="field">
        <label className="label" htmlFor="new-email">
          Email
        </label>
        <input
          id="new-email"
          className="input"
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          autoComplete="off"
        />
      </div>
      <div className="field">
        <label className="label" htmlFor="new-password">
          Temporary password
        </label>
        <input
          id="new-password"
          className="input"
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="new-password"
        />
        <span className="hint">
          At least 12 characters. Share it privately; it is never shown again.
        </span>
      </div>
      <p className="small t3">The account has no roles until you assign one.</p>
    </ReasonDialog>
  );
}

function AssignRole({
  staff,
  subjects,
  onClose,
  onDone,
}: {
  staff: ConsoleStaff;
  subjects: string[];
  onClose: () => void;
  onDone: () => void;
}) {
  const { api } = useAuth();
  const [role, setRole] = useState('author');
  const [subject, setSubject] = useState(
    subjects.includes('*') ? 'mathematics' : (subjects[0] ?? ''),
  );
  const [expires, setExpires] = useState('');
  const options = subjects.includes('*') ? ['mathematics', '*'] : subjects;
  return (
    <ReasonDialog
      title={`Assign a role to ${staff.email}`}
      confirm="Assign role"
      extraValid={!!subject}
      onClose={onClose}
      onConfirm={async (reason) => {
        await api.assignRole(
          staff.id,
          role,
          subject,
          reason,
          expires ? new Date(expires).toISOString() : undefined,
        );
        onDone();
      }}
    >
      <div className="field">
        <label className="label" htmlFor="role">
          Role
        </label>
        <select id="role" className="select" value={role} onChange={(e) => setRole(e.target.value)}>
          {Object.keys(ROLE_LABELS).map((r) => (
            <option key={r} value={r}>
              {ROLE_LABELS[r]}
            </option>
          ))}
        </select>
        <span className="hint">Grants: {(ROLE_PERMISSIONS[role] ?? []).join(', ')}</span>
      </div>
      <div className="field">
        <label className="label" htmlFor="scope">
          Subject
        </label>
        <select
          id="scope"
          className="select"
          value={subject}
          onChange={(e) => setSubject(e.target.value)}
        >
          {options.map((s) => (
            <option key={s} value={s}>
              {scopeName(s)}
            </option>
          ))}
        </select>
      </div>
      <div className="field">
        <label className="label" htmlFor="expires">
          Expires (optional)
        </label>
        <input
          id="expires"
          className="input"
          type="datetime-local"
          value={expires}
          onChange={(e) => setExpires(e.target.value)}
        />
        <span className="hint">A time-bound role stops granting by itself.</span>
      </div>
    </ReasonDialog>
  );
}
