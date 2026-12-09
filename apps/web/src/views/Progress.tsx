import { Html } from '../components/Html';
import { StateBadge } from '../components/StateBadge';
import { objectiveViews, standingText } from '../lib/view';
import { useApp } from '../state';

/** Mastery by objective, with the reason for each state. */
export function Progress() {
  const { pack, server, local, evidence } = useApp();
  if (!pack) return null;
  const views = objectiveViews(pack, server, local, evidence);
  return (
    <div className="stack-lg">
      <div className="page-head">
        <div>
          <h1>Progress</h1>
          <p className="t2">What you can do today, by objective.</p>
        </div>
      </div>
      <div className="list">
        {pack.unit.objectives.map((o) => {
          const v = views.get(o.id)!;
          return (
            <div className="tbl-row" key={o.id}>
              <span className="code">{o.id}</span>
              <div>
                <b>
                  <Html as="span" html={o.titleHtml} />
                </b>
                <p className="small t3">{standingText(v)}</p>
              </div>
              <StateBadge state={v.state} />
            </div>
          );
        })}
      </div>
    </div>
  );
}
