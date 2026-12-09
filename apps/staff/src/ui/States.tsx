import type { ReactNode } from 'react';
import { Icon } from './Icon';
import type { IconName } from './icon-paths';

export function LoadingScreen({ label = 'Loading' }: { label?: string }) {
  return (
    <div className="state-screen" role="status" aria-live="polite">
      <div className="skeleton" style={{ width: '12rem', height: '1rem' }} />
      <span className="sr-only">{label}</span>
    </div>
  );
}

/** Skeleton rows that hold the shape of the content that is on its way. */
export function LoadingRows({ rows = 4 }: { rows?: number }) {
  return (
    <div role="status" aria-live="polite" aria-label="Loading" className="stack">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="skeleton" style={{ height: '2.5rem' }} />
      ))}
    </div>
  );
}

export function EmptyState({
  icon = 'list',
  title,
  children,
  action,
}: {
  icon?: IconName;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="state">
      <span className="ico-wrap">
        <Icon name={icon} />
      </span>
      <h3>{title}</h3>
      {children ? <p className="small">{children}</p> : null}
      {action}
    </div>
  );
}

export function ErrorState({
  title = 'Something went wrong',
  detail,
  onRetry,
}: {
  title?: string;
  detail?: string;
  onRetry?: () => void;
}) {
  return (
    <div className="state" role="alert">
      <span className="ico-wrap">
        <Icon name="alert" />
      </span>
      <h3>{title}</h3>
      {detail ? <p className="small">{detail}</p> : null}
      {onRetry ? (
        <button type="button" className="btn btn-sm" onClick={onRetry}>
          Try again
        </button>
      ) : null}
    </div>
  );
}
