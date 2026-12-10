import { useState } from 'react';
import { useAuth } from '../../auth/AuthProvider';
import { ApiError } from '../../lib/api';
import { studioMessage } from '../../lib/messages';
import { Dialog } from '../../ui/Dialog';

/** What a refused revocation means, in plain words. The server decides; this only explains its answer. */
export function revokeMessage(e: unknown): string {
  if (e instanceof ApiError && e.status === 403 && e.title === 'two_person_rule')
    return 'You wrote this version, so someone else has to revoke its approval.';
  if (e instanceof ApiError && e.status === 403)
    return "You don't have permission to revoke approvals in this subject.";
  if (e instanceof ApiError && e.status === 409 && e.title.startsWith('invalid_transition'))
    return 'This version is no longer approved, so its approval cannot be revoked. The page now shows its current state.';
  return studioMessage(e);
}

/**
 * Revoke approval: approved -> rejected, for an approval that was never published. It is its own action, not a
 * rejection, and it needs a reason. Success is shown only after the server confirms it.
 */
export function RevokeApproval({
  subjectId,
  versionId,
  onChanged,
}: {
  subjectId: string;
  versionId: string;
  /** Called after the server confirmed the revocation, or refused it because the version moved on. */
  onChanged: () => void;
}) {
  const { api } = useAuth();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ready = reason.trim().length >= 5;

  const revoke = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    try {
      await api.revokeApproval(subjectId, versionId, reason.trim());
      setOpen(false);
      onChanged();
    } catch (err) {
      setBusy(false);
      setError(revokeMessage(err));
      // A stale screen: the version already left `approved`, so show what is stored now.
      if (err instanceof ApiError && err.status === 409) onChanged();
    }
  };

  return (
    <>
      <button
        type="button"
        className="btn btn-sm"
        onClick={() => {
          setError(null);
          setReason('');
          setBusy(false);
          setOpen(true);
        }}
      >
        Revoke approval
      </button>
      {open ? (
        <Dialog title="Revoke approval" onClose={() => setOpen(false)} busy={busy}>
          <form className="stack" onSubmit={(e) => void revoke(e)}>
            <p className="t2">
              This withdraws the approval of a version that was never published, and marks it
              rejected. It is recorded as a revocation, not as a review decision.
            </p>
            <p className="small t2">
              The version’s content and its review history are kept as they are, and no release or
              environment changes. To continue, the author starts a new draft from it and takes it
              through checks, blind solve, review and approval again.
            </p>
            <div className="field">
              <label className="label" htmlFor="revoke-reason">
                Reason for revoking
              </label>
              <input
                id="revoke-reason"
                className="input"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                autoComplete="off"
              />
              <span className="hint">Recorded in the audit log. At least 5 characters.</span>
            </div>
            {error ? (
              <div className="alert err" role="alert">
                {error}
              </div>
            ) : null}
            <div className="actions">
              <button type="button" className="btn" onClick={() => setOpen(false)} disabled={busy}>
                Cancel
              </button>
              <button type="submit" className="btn btn-danger" disabled={!ready || busy}>
                {busy ? 'Revoking…' : 'Revoke approval'}
              </button>
            </div>
          </form>
        </Dialog>
      ) : null}
    </>
  );
}
