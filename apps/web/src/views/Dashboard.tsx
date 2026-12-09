import { ContinueCard } from './Learn';
import { StateBadge } from '../components/StateBadge';
import { Html } from '../components/Html';
import { href } from '../lib/route';
import { objectiveViews } from '../lib/view';
import { useApp } from '../state';

/** Home. The full learner dashboard is built up in this file milestone by milestone. */
export function Dashboard() {
  const { pack, learner, server, local, evidence } = useApp();
  if (!pack) return null;
  const views = objectiveViews(pack, server, local, evidence);
  const resume = learner.lastLesson && !learner.lessons[learner.lastLesson]?.completedAt;
  return (
    <div className="stack-lg">
      <div className="greet">
        <p className="overline">Welcome</p>
        <h1>
          {pack.unit.subject.name}: {pack.unit.title}
        </h1>
      </div>
      {resume && learner.lastLesson ? (
        <ContinueCard objectiveId={learner.lastLesson} />
      ) : (
        <section className="focus-panel">
          <div className="stack">
            <p className="kind">Start here</p>
            <h2>{pack.unit.title}</h2>
            <p className="t2">
              Learn an idea, practise it, then sit a timed paper. Each works on its own.
            </p>
            <div className="row">
              <a className="btn btn-primary btn-lg" href={href.unit(pack.unit.id)}>
                Start learning
              </a>
            </div>
          </div>
        </section>
      )}
      <section aria-labelledby="obj-h">
        <div className="section-head">
          <h2 id="obj-h">Objectives</h2>
        </div>
        <div className="list">
          {pack.unit.objectives.map((o) => {
            const v = views.get(o.id);
            return (
              <a className="row-item" key={o.id} href={href.lesson(o.id)}>
                <span className="code">{o.id}</span>
                <Html as="span" html={o.titleHtml} />
                {v && <StateBadge state={v.state} />}
              </a>
            );
          })}
        </div>
      </section>
    </div>
  );
}
