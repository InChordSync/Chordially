import type { IconName } from '../ui/icon-paths';
import { EmptyState } from '../ui/States';

/** A permission-gated destination whose screens arrive in a later L1/L2 increment. */
export function ComingSoon({
  title,
  icon,
  children,
}: {
  title: string;
  icon: IconName;
  children: string;
}) {
  return (
    <>
      <div className="page-head">
        <div>
          <h1>{title}</h1>
        </div>
      </div>
      <div className="card">
        <EmptyState icon={icon} title={`${title} is coming in the next increment`}>
          {children}
        </EmptyState>
      </div>
    </>
  );
}
