import { useAuth } from '../../auth/AuthProvider';
import type { Feedback } from '../../lib/api';
import { studioMessage } from '../../lib/messages';
import { useAsync } from '../../lib/useAsync';
import { when } from '../../ui/VersionBadge';
import { REVIEW_BADGE } from '../review/ReviewQueue';

const OUTCOME = {
  clean: 'Complete: no blocking findings',
  changes_requested: 'Returned with findings',
} as const;

/** What the author may see of the reviews of their version: outcomes and the findings shared with them. */
export function FeedbackPanel({
  subjectId,
  versionId,
  titleOf,
}: {
  subjectId: string;
  versionId: string;
  titleOf: (kind: string, id: string) => string;
}) {
  const { api } = useAuth();
  const data = useAsync<Feedback>(
    () => api.feedback(subjectId, versionId),
    `${subjectId}/${versionId}`,
  );
  if (data.status === 'loading')
    return (
      <div className="card" aria-busy="true">
        <div className="card-head">
          <h3>Review feedback</h3>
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
  const fb = data.data;
  const [cls, text] = REVIEW_BADGE[fb.status];
  const blocking = fb.reviews.flatMap((r) => r.findings).filter((f) => f.blocksApproval).length;
  return (
    <section className="card" aria-label="Review feedback">
      <div className="card-head">
        <h3>Review feedback</h3>
        <div className="row" style={{ gap: 'var(--s-3)' }}>
          <span className={cls}>{text}</span>
          <button type="button" className="btn btn-sm" onClick={data.reload}>
            Refresh
          </button>
        </div>
      </div>
      {blocking > 0 ? (
        <div className="alert warn" role="status" style={{ margin: 'var(--s-4) var(--s-5) 0' }}>
          {blocking} {blocking === 1 ? 'finding blocks' : 'findings block'} approval of this
          version. Address {blocking === 1 ? 'it' : 'them'} in a new draft and submit that for
          review.
        </div>
      ) : null}
      {fb.reviews.length === 0 ? (
        <p className="small t3" style={{ padding: 'var(--s-5)' }}>
          No review has been submitted yet. Findings appear here once a reviewer submits theirs.
        </p>
      ) : (
        fb.reviews.map((r) => (
          <div key={r.label} style={{ padding: 'var(--s-4) var(--s-5)' }}>
            <p>
              <b>{r.label}</b> · {OUTCOME[r.outcome]} · {when(r.submittedAt)}
            </p>
            {r.findings.length === 0 ? (
              <p className="small t3">No findings were shared with you.</p>
            ) : (
              <ul className="plain" aria-label={`Findings from ${r.label}`}>
                {r.findings.map((f) => (
                  <li key={f.id} className="ver-row">
                    <div>
                      <b>{titleOf(f.locationKind, f.locationId)}</b>
                      <div className="meta">
                        <span>{f.category}</span>
                        <span>{f.severity}</span>
                        {f.resolved ? <span>Resolved by the reviewer</span> : null}
                        {f.blocksApproval ? (
                          <span className="badge err">Blocks approval</span>
                        ) : (
                          <span>Does not block approval</span>
                        )}
                      </div>
                      <p className="small">{f.text}</p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ))
      )}
    </section>
  );
}
