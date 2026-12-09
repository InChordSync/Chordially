import type { VersionState } from '../lib/api';

export const STATE_LABEL: Record<VersionState, string> = {
  draft: 'Draft',
  in_review: 'In review',
  approved: 'Approved',
  published: 'Published',
  withdrawn: 'Withdrawn',
  rejected: 'Rejected',
};
const STATE_BADGE: Record<VersionState, string> = {
  draft: 'badge',
  in_review: 'badge warn',
  approved: 'badge info',
  published: 'badge ok',
  withdrawn: 'badge',
  rejected: 'badge err',
};

export function VersionBadge({ state }: { state: VersionState }) {
  return <span className={STATE_BADGE[state]}>{STATE_LABEL[state]}</span>;
}

export function CheckBadge({ ok, count }: { ok: boolean; count: number }) {
  return ok ? (
    <span className="badge ok">Checks passed</span>
  ) : (
    <span className="badge err">
      {count} {count === 1 ? 'problem' : 'problems'}
    </span>
  );
}

export const when = (iso: string) =>
  new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(iso));
export const day = (iso: string) =>
  new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' }).format(new Date(iso));
