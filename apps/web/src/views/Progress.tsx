import { Html } from '../components/Html';
import { StateBadge } from '../components/StateBadge';
import { standingOf } from '../lib/learner';
import { href } from '../lib/route';
import { objectiveViews, standingText } from '../lib/view';
import { useApp } from '../state';

/** Mastery by objective, how much of it is verified, and why each objective stands where it does. */
export function Progress() {
  const { pack, server, local, evidence, auth } = useApp();
  if (!pack) return null;
  const views = objectiveViews(pack, server, local, evidence);
  const tally = (objectiveId: string) => {
    const mine = evidence.filter(
      (e) => e.mode !== 'learn' && pack.items.get(e.itemId)?.objectiveId === objectiveId,
    );
    const by = { verified: 0, pending: 0, not_counted: 0, rejected: 0 };
    for (const e of mine) by[standingOf(e)] += 1;
    return by;
  };
  return (
    <div className="stack-lg">
      <div className="page-head">
        <div>
          <h1>Progress</h1>
          <p className="t2">
            What you can do today, by objective. Only answers the server has verified count towards
            Mastered.
          </p>
        </div>
      </div>
      {auth.status === 'guest' && (
        <aside className="card pad-sm" aria-labelledby="keep-h">
          <h2 id="keep-h" className="h3">
            Keep your progress with an account
          </h2>
          <p className="t2 small">
            Optional. You never need an account to learn. An account keeps your answers if you lose
            this device and lets you continue on another one.
          </p>
          <a className="btn btn-sm" href={href.account()}>
            Create an account or sign in
          </a>
        </aside>
      )}
      <div className="list">
        {pack.unit.objectives.map((o) => {
          const v = views.get(o.id)!;
          const t = tally(o.id);
          return (
            <div className="tbl-row" key={o.id}>
              <span className="code">{o.id}</span>
              <div className="stack-sm">
                <b>
                  <Html as="span" html={o.titleHtml} />
                </b>
                <p className="small t3">{standingText(v)}</p>
                {v.windowSize > 0 && (
                  <p className="small t3">
                    {v.correctInWindow} of your last {Math.min(v.windowSize, v.qualifyingAttempts)}{' '}
                    counted answers were correct.
                  </p>
                )}
                <p className="small t3">
                  Answers on this device: {t.verified} verified · {t.pending} waiting to sync ·{' '}
                  {t.not_counted} saved, not counted
                  {t.rejected > 0 ? ` · ${t.rejected} not accepted` : ''}
                </p>
                {v.persistentMisconceptions.length > 0 && (
                  <p className="small">
                    Repeated slip:{' '}
                    {v.persistentMisconceptions
                      .map((m) => pack.unit.misconceptions.find((x) => x.id === m)?.label ?? m)
                      .join('; ')}
                  </p>
                )}
                <p className="rowwrap">
                  <a className="btn btn-sm" href={href.lesson(o.id)}>
                    Lesson<span className="sr-only"> {o.id}</span>
                  </a>
                  <a className="btn btn-sm" href={href.practise(o.id)}>
                    Practise<span className="sr-only"> {o.id}</span>
                  </a>
                </p>
              </div>
              <StateBadge state={v.state} />
            </div>
          );
        })}
      </div>
      <section aria-labelledby="key-h" className="stack-sm">
        <h2 id="key-h">What the states mean</h2>
        <ul className="plain stack-sm small t2">
          <li>
            <b>Not started / Learning:</b> not enough counted answers yet to say how well you know
            it.
          </li>
          <li>
            <b>Practising:</b> you are getting answers right and building towards Mastered.
          </li>
          <li>
            <b>Mastered / Secure:</b> consistently right on different questions, and (for Secure)
            still right days later.
          </li>
          <li>
            <b>Needs review:</b> you had it, and recent answers show it needs another look.
          </li>
        </ul>
      </section>
    </div>
  );
}
