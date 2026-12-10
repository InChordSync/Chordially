import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useAuth } from '../../auth/AuthProvider';
import { ApiError } from '../../lib/api';
import type { ReviewLabel, ReviewQueueRow } from '../../lib/api';
import { studioSubjects } from '../../lib/permissions';
import { subjectName, unitName } from '../../lib/unit';
import { useAsync } from '../../lib/useAsync';
import { EmptyState, ErrorState, LoadingRows } from '../../ui/States';
import { CheckBadge, VersionBadge, when } from '../../ui/VersionBadge';
import { DEFAULT_SUBJECT } from '../StudioOverview';

export const REVIEW_BADGE: Record<ReviewLabel, [string, string]> = {
  not_started: ['badge', 'Not started'],
  in_progress: ['badge warn', 'In progress'],
  returned: ['badge err', 'Returned with findings'],
  complete: ['badge ok', 'Complete'],
};

type Filter = 'all' | 'pending' | 'progress' | 'done';
const FILTERS: [Filter, string][] = [
  ['all', 'All'],
  ['pending', 'Pending'],
  ['progress', 'In progress'],
  ['done', 'Completed'],
];
const inFilter = (r: ReviewQueueRow, f: Filter) =>
  f === 'all' ||
  (f === 'pending' && r.review === 'not_started') ||
  (f === 'progress' && r.review === 'in_progress') ||
  (f === 'done' && (r.review === 'returned' || r.review === 'complete'));

const at = (r: ReviewQueueRow) => (r.submittedAt ? Date.parse(r.submittedAt) : 0);

export function ReviewQueue() {
  const { state, api } = useAuth();
  const [params, setParams] = useSearchParams();
  const [filter, setFilter] = useState<Filter>('all');
  const [order, setOrder] = useState<'new' | 'old'>('new');
  const assignments = state.status === 'authenticated' ? state.me.assignments : [];
  const subjects = studioSubjects(assignments, DEFAULT_SUBJECT);
  const requested = params.get('subject');
  const subject = requested && subjects.includes(requested) ? requested : (subjects[0] ?? '');
  const data = useAsync(() => api.reviewQueue(subject), subject);

  const rows =
    data.status === 'ready'
      ? data.data.reviews
          .filter((r) => inFilter(r, filter))
          .sort((a, b) => (order === 'new' ? at(b) - at(a) : at(a) - at(b)))
      : [];
  const all = data.status === 'ready' ? data.data.reviews : [];

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Review queue</h1>
          <p className="t2">
            {subjectName(subject)} · versions waiting for an independent review. Your own work never
            appears here.
          </p>
        </div>
        {subjects.length > 1 ? (
          <div className="field" style={{ minWidth: 200 }}>
            <label className="label" htmlFor="rq-subject">
              Subject
            </label>
            <select
              id="rq-subject"
              className="select"
              value={subject}
              onChange={(e) => setParams({ subject: e.target.value })}
            >
              {subjects.map((s) => (
                <option key={s} value={s}>
                  {subjectName(s)}
                </option>
              ))}
            </select>
          </div>
        ) : null}
      </div>

      {data.status === 'loading' ? <LoadingRows rows={4} /> : null}
      {data.status === 'error' ? (
        <ErrorState
          title={
            data.error instanceof ApiError && data.error.status === 403
              ? 'You cannot review this subject'
              : 'Could not load the review queue'
          }
          detail={
            data.error instanceof ApiError && data.error.status === 403
              ? 'Your role does not include reviewing in this subject.'
              : 'The server could not complete the request.'
          }
          onRetry={data.reload}
        />
      ) : null}

      {data.status === 'ready' && all.length === 0 ? (
        <EmptyState icon="eye" title="Nothing is waiting for review">
          When another author submits a version in {subjectName(subject)}, it appears here.
        </EmptyState>
      ) : null}

      {data.status === 'ready' && all.length > 0 ? (
        <section className="card" aria-labelledby="rq-h">
          <div className="card-head">
            <h3 id="rq-h">Versions</h3>
            <div className="row" style={{ gap: 'var(--s-3)', flexWrap: 'wrap' }}>
              <div className="segmented" role="group" aria-label="Filter by review status">
                {FILTERS.map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={filter === key}
                    onClick={() => setFilter(key)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <label className="sr-only" htmlFor="rq-order">
                Sort
              </label>
              <select
                id="rq-order"
                className="select"
                value={order}
                onChange={(e) => setOrder(e.target.value as 'new' | 'old')}
              >
                <option value="new">Newest submitted first</option>
                <option value="old">Oldest submitted first</option>
              </select>
            </div>
          </div>
          {rows.length === 0 ? (
            <p className="small t3" style={{ padding: 'var(--s-5)' }}>
              No versions match this filter.
            </p>
          ) : (
            <ul className="plain" aria-label="Review queue">
              {rows.map((r) => {
                const [cls, label] = REVIEW_BADGE[r.review];
                return (
                  <li key={r.id} className="ver-row">
                    <div>
                      <Link
                        to={`/studio/review/${encodeURIComponent(subject)}/${encodeURIComponent(r.id)}`}
                      >
                        <b>{unitName(r.unitId)}</b> · {r.label}
                      </Link>
                      <div className="meta">
                        <span>{subjectName(subject)}</span>
                        <span>By another author</span>
                        <span>
                          {r.submittedAt ? `Submitted ${when(r.submittedAt)}` : 'Not submitted'}
                        </span>
                      </div>
                    </div>
                    <div className="row" style={{ gap: 'var(--s-2)', flexWrap: 'wrap' }}>
                      <VersionBadge state={r.state} />
                      <CheckBadge ok={r.validation.ok} count={r.validation.problems} />
                      <span className={cls}>{label}</span>
                      <Link
                        className="btn btn-sm"
                        to={`/studio/review/${encodeURIComponent(subject)}/${encodeURIComponent(r.id)}`}
                      >
                        {r.review === 'not_started'
                          ? 'Start review'
                          : r.review === 'in_progress'
                            ? 'Continue'
                            : 'View'}
                      </Link>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      ) : null}
    </>
  );
}
