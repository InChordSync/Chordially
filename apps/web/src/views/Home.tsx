import { StateBadge } from '../components/StateBadge';
import { useApp } from '../state';
import type { MasteryState } from '@chordially/contracts';

export function Home() {
  const { pack, local, server, evidence } = useApp();
  if (!pack) return null;
  const serverBy = new Map(server?.objectives.map((o) => [o.objectiveId, o]));
  return (
    <>
      <section className="card">
        <h2>
          {pack.unit.subject.name}: {pack.unit.title}
        </h2>
        <p className="muted">
          Three ways to work: <strong>Learn</strong> to understand an idea,{' '}
          <strong>Practise</strong> to build skill,
          <strong> Exam prep</strong> for a timed paper. Each works on its own.
        </p>
        <p>
          <a className="btn primary" href="#/exam">
            Start exam prep
          </a>
        </p>
      </section>
      <section aria-labelledby="obj-h">
        <h2 id="obj-h">Objectives</h2>
        {pack.unit.objectives.map((o) => {
          const s = serverBy.get(o.id);
          const l = local.get(o.id);
          const state = (s?.state ?? l?.state ?? 'not_started') as MasteryState;
          const reason = s?.reason ?? l?.reason ?? '';
          return (
            <article className="card" key={o.id}>
              <div className="row">
                <h3 style={{ margin: 0 }}>
                  {o.id}: <span dangerouslySetInnerHTML={{ __html: o.titleHtml }} />
                </h3>
                <StateBadge state={state} />
              </div>
              <p className="muted">
                {reason}
                {!s && evidence.length > 0
                  ? ' (calculated on this device; it updates when you sync)'
                  : ''}
              </p>
              {o.extension && <p className="muted">Extension topic.</p>}
              <div className="actions">
                <a className="btn" href={`#/learn/${o.id}`}>
                  Learn
                </a>
                <a className="btn" href={`#/practise/${o.id}`}>
                  Practise
                </a>
              </div>
            </article>
          );
        })}
      </section>
      {server && (
        <p className="muted">
          {Object.entries(server.counts)
            .filter(([, n]) => n > 0)
            .map(([k, n]) => `${n} ${k.replace('_', ' ')}`)
            .join(', ') || 'No progress yet'}
        </p>
      )}
    </>
  );
}
