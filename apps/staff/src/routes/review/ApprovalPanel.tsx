import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../auth/AuthProvider';
import type { ApprovalStatus, VersionState } from '../../lib/api';
import { approvalReasons, studioMessage } from '../../lib/messages';
import { useAsync } from '../../lib/useAsync';
import { Dialog } from '../../ui/Dialog';
import { RevokeApproval } from './RevokeApproval';

/**
 * The approval step for a version in review: whether the caller can approve it now and, if not, why, as the server
 * reports it. The server decides; this panel only shows its answer and never treats an approval as done until the
 * server has confirmed it.
 */
export function ApprovalPanel({
  subjectId,
  versionId,
  refreshKey,
  onApproved,
}: {
  subjectId: string;
  versionId: string;
  /** Changes whenever the caller's own review changes, so the panel asks the server again. */
  refreshKey: string;
  onApproved: (state: VersionState) => void;
}) {
  const { api } = useAuth();
  const data = useAsync<ApprovalStatus>(
    () => api.approval(subjectId, versionId),
    `${subjectId}/${versionId}/${refreshKey}`,
  );
  const [confirm, setConfirm] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [approved, setApproved] = useState(false);

  if (data.status === 'loading')
    return (
      <div className="card" aria-busy="true">
        <div className="card-head">
          <h3>Approval</h3>
        </div>
        <div className="skeleton" style={{ height: '3rem', margin: 'var(--s-4)' }} />
      </div>
    );
  if (data.status === 'error')
    return (
      <div className="alert err" role="alert">
        {studioMessage(data.error)}{' '}
        <button type="button" className="link-btn" onClick={data.reload}>
          Try again
        </button>
      </div>
    );
  const a = data.data;
  const inReview = a.state === 'in_review';
  return (
    <section className="card" aria-label="Approval">
      <div className="card-head">
        <h3>Approval</h3>
        <span className={`badge${a.eligible ? ' ok' : inReview ? ' warn' : ''}`}>
          {a.eligible ? 'Ready to approve' : inReview ? 'Not yet approvable' : a.state}
        </span>
      </div>
      <div className="card-body stack">
        {approved ? (
          <div className="alert ok" role="status">
            <span>Approved. It can now be published.</span>{' '}
            <Link to="/studio/releases">Open Releases</Link>
          </div>
        ) : null}
        {refusal ? (
          <div className="alert err" role="alert">
            {refusal}
          </div>
        ) : null}
        <p className="small t2">
          {a.submittedReviews} submitted {a.submittedReviews === 1 ? 'review' : 'reviews'} (
          {a.cleanReviews} complete) · {a.openBlockingFindings} open blocking{' '}
          {a.openBlockingFindings === 1 ? 'finding' : 'findings'}
          {a.reviewsInProgress ? ` · ${a.reviewsInProgress} still in progress` : ''}
        </p>
        {a.state === 'approved' ? (
          <div className="stack">
            <p className="small t2">
              Approved and not yet published. Publication checks the review again; an approval that
              should not stand can be revoked.
            </p>
            <div>
              <RevokeApproval
                subjectId={subjectId}
                versionId={versionId}
                onChanged={() => {
                  setApproved(false);
                  data.reload();
                  onApproved(a.state);
                }}
              />
            </div>
          </div>
        ) : a.eligible ? (
          <button
            type="button"
            className="btn btn-primary"
            style={{ width: 'fit-content' }}
            onClick={() => {
              setRefusal(null);
              setConfirm(true);
            }}
          >
            Approve version
          </button>
        ) : a.reasons.length ? (
          <ul className="small" aria-label="Why approval is not available">
            {approvalReasons(a.reasons).map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        ) : null}
      </div>
      {confirm ? (
        <ApproveDialog
          subjectId={subjectId}
          versionId={versionId}
          onClose={() => setConfirm(false)}
          onDone={(state) => {
            setConfirm(false);
            setApproved(true);
            data.reload();
            onApproved(state);
          }}
          onRefused={(message) => {
            // The server's answer stands: show why, and ask again so the panel matches what is stored.
            setConfirm(false);
            setRefusal(message);
            data.reload();
          }}
        />
      ) : null}
    </section>
  );
}

function ApproveDialog({
  subjectId,
  versionId,
  onClose,
  onDone,
  onRefused,
}: {
  subjectId: string;
  versionId: string;
  onClose: () => void;
  onDone: (state: VersionState) => void;
  onRefused: (message: string) => void;
}) {
  const { api } = useAuth();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const ready = reason.trim().length >= 5;
  const approve = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    try {
      const res = await api.approve(subjectId, versionId, reason.trim());
      onDone(res.state);
    } catch (err) {
      onRefused(studioMessage(err));
    }
  };
  return (
    <Dialog title="Approve version" onClose={onClose} busy={busy}>
      <form className="stack" onSubmit={(e) => void approve(e)}>
        <p className="t2">
          The server checks the review, its findings and the blind solve again before it records the
          approval. Approval does not publish the version.
        </p>
        <div className="field">
          <label className="label" htmlFor="approve-reason">
            Reason for approval
          </label>
          <input
            id="approve-reason"
            className="input"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            autoComplete="off"
          />
          <span className="hint">Recorded in the audit log. At least 5 characters.</span>
        </div>
        <div className="actions">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={!ready || busy}>
            {busy ? 'Approving…' : 'Approve'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
