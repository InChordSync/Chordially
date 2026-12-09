import { Link } from 'react-router-dom';
import { useAuth } from '../auth/AuthProvider';
import { Icon } from '../ui/Icon';
import { visibleItems } from '../shell/nav';

const BLURB: Record<string, string> = {
  '/console/staff': 'Invite people, assign roles by subject, and disable accounts.',
  '/console/audit': 'Search every recorded action with its reason.',
  '/console/flags': 'Turn features on or off, with a reason on record.',
};

export function ConsoleOverview() {
  const { state } = useAuth();
  const assignments = state.status === 'authenticated' ? state.me.assignments : [];
  const items = visibleItems('console', assignments).filter((i) => i.to !== '/console');
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Overview</h1>
          <p className="t2">
            Operate the platform. Every administrative action needs a reason and is audited.
          </p>
        </div>
      </div>
      <div className="list boxed">
        {items.map((i) => (
          <Link key={i.to} className="row-item" to={i.to}>
            <span className="lead-ico">
              <Icon name={i.icon} />
            </span>
            <div>
              <b>{i.label}</b>
              <div className="small t3">{BLURB[i.to]}</div>
            </div>
            <Icon name="chev" />
          </Link>
        ))}
      </div>
    </>
  );
}
