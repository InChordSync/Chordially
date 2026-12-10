import { useState } from 'react';
import type { ReactNode } from 'react';
import { consoleMessage } from '../../lib/messages';
import { Dialog } from '../../ui/Dialog';

/**
 * Every administrative change needs a reason that goes into the audit log. The dialog sends the change only when the
 * reason is long enough, shows the server's refusal in plain words, and closes only after the server confirmed it.
 */
export function ReasonDialog({
  title,
  confirm,
  danger = false,
  children,
  onConfirm,
  onClose,
  extraValid = true,
}: {
  title: string;
  confirm: string;
  danger?: boolean;
  children?: ReactNode;
  onConfirm: (reason: string) => Promise<void>;
  onClose: () => void;
  extraValid?: boolean;
}) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ready = reason.trim().length >= 5 && extraValid;
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onConfirm(reason.trim());
      onClose();
    } catch (err) {
      setBusy(false);
      setError(consoleMessage(err));
    }
  };
  return (
    <Dialog title={title} onClose={onClose} busy={busy}>
      <form className="stack" onSubmit={(e) => void submit(e)}>
        {children}
        <div className="field">
          <label className="label" htmlFor="admin-reason">
            Reason
          </label>
          <input
            id="admin-reason"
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
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button
            type="submit"
            className={`btn ${danger ? 'btn-danger' : 'btn-primary'}`}
            disabled={!ready || busy}
          >
            {busy ? 'Saving…' : confirm}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

export const when = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString(undefined, {
        dateStyle: 'medium',
        timeStyle: 'short',
      })
    : '—';
