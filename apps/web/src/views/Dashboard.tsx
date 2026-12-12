import { useMemo } from 'react';
import type { CSSProperties } from 'react';
import { Html } from '../components/Html';
import { StateBadge } from '../components/StateBadge';
import { formatClock, remainingMs } from '../lib/exam';
import { activeExam, activePractice, shownCorrect, standingOf } from '../lib/learner';
import { needsWork, recentActivity, suggest } from '../lib/recommend';
import { href } from '../lib/route';
import { isFirm, objectiveViews } from '../lib/view';
import type { ObjectiveView } from '../lib/view';
import { useApp } from '../state';
import { Icon } from '../ui/Icon';
import { ContinueCard } from './Learn';
import { subjectTone } from '../lib/subjects';
import type { Suggestion } from '../lib/recommend';
import { SessionRow } from './Practise';

/** How many objectives sit in each broad state. Counts, never an averaged percentage. */
export function stateCounts(views: Map<string, ObjectiveView>) {
  let firm = 0;
  let building = 0;
  let review = 0;
  let fresh = 0;
  for (const v of views.values()) {
    if (isFirm(v)) firm += 1;
    else if (v.state === 'needs_review') review += 1;
    else if (v.state === 'not_started') fresh += 1;
    else building += 1;
  }
  return { firm, building, review, fresh, total: views.size };
}

/** A suggestion's title with its objective's mathematics set properly, not as plain text. */
function Rich({
  s,
  unit,
}: {
  s: Suggestion;
  unit: { objectives: { id: string; title: string; titleHtml: string }[] };
}) {
  const o = s.objectiveId ? unit.objectives.find((x) => x.id === s.objectiveId) : undefined;
  return o && s.title.includes(o.title) ? (
    <Html as="span" html={s.title.replace(o.title, o.titleHtml)} />
  ) : (
    <>{s.title}</>
  );
}

export function Dashboard() {
  const { pack, learner, server, local, evidence, pending, subjects, subjectId } = useApp();
  const views = useMemo(
    () => (pack ? objectiveViews(pack, server, local, evidence) : new Map<string, ObjectiveView>()),
    [pack, server, local, evidence],
  );
  if (!pack) return null;
  const unit = pack.unit;
  const counts = stateCounts(views);
  const suggestions = suggest(unit, views, learner);
  const attention = needsWork(unit, views);
  const activity = recentActivity(unit, learner);
  const exam = activeExam(learner);
  const practice = activePractice(learner);
  const lesson =
    learner.lastLesson && !learner.lessons[learner.lastLesson]?.completedAt
      ? learner.lastLesson
      : undefined;
  const sessions = learner.practice.filter((s) => s.finishedAt).slice(0, 3);
  const exams = learner.exams.filter((e) => e.status === 'submitted').slice(0, 3);
  const byId = new Map(evidence.map((e) => [e.evidenceId, e]));
  const lessonsDone = unit.lessons.filter(
    (l) => learner.lessons[l.objectiveId]?.completedAt,
  ).length;
  const verified = [...views.values()].some((v) => v.source === 'verified');
  const first = suggestions[0];
  const counted = evidence.filter(
    (e) => e.mode !== 'learn' && standingOf(e) === 'verified' && pack.items.has(e.itemId),
  ).length;
  const hour = new Date().getHours();
  const hello =
    hour < 5 ? 'Hello' : hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const lessonPct = unit.lessons.length ? Math.round((lessonsDone / unit.lessons.length) * 100) : 0;
  const started = lessonsDone > 0 || evidence.length > 0 || !!learner.lastLesson;

  return (
    <div className="stack-lg">
      <div className="greet">
        <p className="eyebrow">{hello}</p>
        <h1>Your learning</h1>
        <p className="t2">
          {started
            ? `You are learning ${unit.subject.name}. Pick up where you left off.`
            : `Start with one short lesson in ${unit.subject.name}. Your progress is saved as you go.`}
        </p>
      </div>

      {exam ? (
        <section className="focus-panel" aria-label="Resume your exam">
          <div className="stack">
            <p className="kind">An exam is in progress</p>
            <h2>{exam.title}</h2>
            <p className="t2">
              {formatClock(Math.ceil(remainingMs(exam) / 1000))} left. The clock keeps running until
              you submit.
            </p>
            <div className="row">
              <a className="btn btn-primary btn-lg" href={href.exam()}>
                Resume your exam <Icon name="arrow" size="sm" />
              </a>
            </div>
          </div>
        </section>
      ) : practice ? (
        <section className="focus-panel" aria-label="Resume practice">
          <div className="stack">
            <p className="kind">A practice session is in progress</p>
            <h2>
              {practice.objectiveIds.length === 1
                ? `Practise ${practice.objectiveIds[0]}`
                : 'Mixed practice'}
            </h2>
            <p className="t2">
              {practice.answers.filter((a) => a.attempt === 1).length} of {practice.size} answered.
            </p>
            <div className="row">
              <a className="btn btn-primary btn-lg" href={href.practise()}>
                Resume practice <Icon name="arrow" size="sm" />
              </a>
            </div>
          </div>
        </section>
      ) : lesson ? (
        <ContinueCard objectiveId={lesson} />
      ) : (
        <section className="focus-panel hero-card" aria-label="Start here">
          <div className="stack">
            <p className="kind">{first ? 'Suggested next' : 'Start here'}</p>
            <h2>{first ? <Rich s={first} unit={unit} /> : unit.title}</h2>
            <p className="t2">
              {first?.reason ??
                'Learn an idea, practise it, then sit a timed paper. Each works on its own.'}
            </p>
            <div className="row">
              <a className="btn btn-primary btn-lg" href={first?.href ?? href.unit(unit.id)}>
                {first?.kind === 'learn' ? 'Start the lesson' : first ? 'Go' : 'Start learning'}
              </a>
            </div>
          </div>
        </section>
      )}

      {pending > 0 && (
        <p className="alert info" role="status">
          <Icon name="download" />
          <span>
            {pending} answer{pending === 1 ? '' : 's'} waiting to sync. They are saved here and not
            yet counted towards your progress.
          </span>
        </p>
      )}

      <ul className="stat-tiles" aria-label="Your progress at a glance">
        <li className="card pad-sm">
          <span className="ring" style={{ '--p': lessonPct } as CSSProperties} aria-hidden="true">
            <span>
              {lessonsDone}/{unit.lessons.length}
            </span>
          </span>
          <div className="fact">
            <b>
              {lessonsDone} of {unit.lessons.length}
            </b>
            <span>lessons finished</span>
          </div>
        </li>
        <li className="card pad-sm">
          <span className="stat-ico tone-sage" aria-hidden="true">
            <Icon name="check2" />
          </span>
          <div className="fact">
            <b>
              {counts.firm} of {counts.total}
            </b>
            <span>objectives mastered</span>
          </div>
        </li>
        <li className="card pad-sm">
          <span className="stat-ico tone-sky" aria-hidden="true">
            <Icon name="practise" />
          </span>
          <div className="fact">
            <b>{counted}</b>
            <span>answers counted</span>
          </div>
        </li>
      </ul>

      <div className="cols-main">
        <div className="stack-lg">
          <section aria-labelledby="ov-h" className="card session-card">
            <div className="section-head">
              <h2 id="ov-h">Overall progress</h2>
              <a className="btn btn-sm btn-ghost" href={href.progress()}>
                Details
              </a>
            </div>
            <p>
              <b>
                {counts.firm} of {counts.total}
              </b>{' '}
              objectives mastered
              {counts.firm === 0 && counts.building + counts.review === 0
                ? '. Nothing counted yet.'
                : '.'}
            </p>
            <div
              className="bar"
              role="img"
              aria-label={`${counts.firm} mastered, ${counts.building} building, ${counts.review} need review, ${counts.fresh} not started`}
            >
              <span
                className="s-mastered"
                style={{ width: `${(counts.firm / counts.total) * 100}%` }}
              />
              <span
                className="s-learning"
                style={{ width: `${(counts.building / counts.total) * 100}%` }}
              />
              <span
                className="s-review"
                style={{ width: `${(counts.review / counts.total) * 100}%` }}
              />
            </div>
            <div className="bar-legend">
              <span>
                <i className="dot-key" style={{ background: 'var(--accent)' }} />
                Mastered {counts.firm}
              </span>
              <span>
                <i className="dot-key" style={{ background: 'var(--accent-soft-2)' }} />
                Building {counts.building}
              </span>
              <span>
                <i className="dot-key" style={{ background: 'var(--warn-icon)' }} />
                Needs review {counts.review}
              </span>
              <span>Not started {counts.fresh}</span>
            </div>
            <p className="muted-note">
              {verified
                ? `Confirmed by the server from ${counted} counted answer${counted === 1 ? '' : 's'}.`
                : evidence.some((e) => e.mode !== 'learn')
                  ? 'Calculated on this device from your answers; it is confirmed when they sync.'
                  : 'Mastery is built from answers you give without hints or guesses. It shows what you can do today, never a percentage.'}
            </p>
          </section>

          {suggestions.length > 0 && (
            <section aria-labelledby="sg-h">
              <div className="section-head">
                <h2 id="sg-h">Recommended for you</h2>
              </div>
              <div className="list">
                {suggestions.map((s) => (
                  <a className="row-item" key={s.id} href={s.href}>
                    <span className="lead-ico">
                      <Icon
                        name={
                          s.kind === 'learn' ? 'learn' : s.kind === 'exam' ? 'exam' : 'practise'
                        }
                      />
                    </span>
                    <div>
                      <b>
                        <Rich s={s} unit={unit} />
                      </b>
                      <div className="small t3">{s.reason}</div>
                    </div>
                    {s.kind === 'review' ? (
                      <span className="badge warn">Review</span>
                    ) : (
                      <Icon name="chev" size="sm" />
                    )}
                  </a>
                ))}
              </div>
            </section>
          )}

          {attention.length > 0 && (
            <section aria-labelledby="na-h">
              <div className="section-head">
                <h2 id="na-h">Areas needing improvement</h2>
              </div>
              <div className="list">
                {attention.map((a) => (
                  <a className="row-item" key={a.objectiveId} href={href.practise(a.objectiveId)}>
                    <span className="code">{a.objectiveId}</span>
                    <div>
                      <b>
                        <Html
                          as="span"
                          html={
                            unit.objectives.find((o) => o.id === a.objectiveId)?.titleHtml ?? ''
                          }
                        />
                      </b>
                      <div className="small t3">
                        {a.lapsed ? a.view.reason : null}
                        {a.slips.map(
                          (m) =>
                            ` Repeated slip: ${unit.misconceptions.find((x) => x.id === m)?.label ?? m}.`,
                        )}
                      </div>
                    </div>
                    <Icon name="chev" size="sm" />
                  </a>
                ))}
              </div>
            </section>
          )}

          <section aria-labelledby="ra-h">
            <div className="section-head">
              <h2 id="ra-h">Recent activity</h2>
            </div>
            {activity.length === 0 ? (
              <p className="t2">Nothing yet. Your lessons, practice and papers will appear here.</p>
            ) : (
              <div className="list">
                {activity.map((a) => (
                  <a className="row-item" key={`${a.at}:${a.text}`} href={a.href}>
                    <span className="lead-ico">
                      <Icon name="clock" />
                    </span>
                    <div>
                      <b>{a.text}</b>
                      <div className="small t3">{new Date(a.at).toLocaleString()}</div>
                    </div>
                    <Icon name="chev" size="sm" />
                  </a>
                ))}
              </div>
            )}
          </section>

          <div className="grid-2">
            <section aria-labelledby="rp-h">
              <div className="section-head">
                <h2 id="rp-h">Recent practice</h2>
              </div>
              {sessions.length === 0 ? (
                <p className="t2">No practice sessions yet.</p>
              ) : (
                <div className="list">
                  {sessions.map((s) => (
                    <SessionRow key={s.id} session={s} />
                  ))}
                </div>
              )}
            </section>
            <section aria-labelledby="eh-h">
              <div className="section-head">
                <h2 id="eh-h">Exam history</h2>
              </div>
              {exams.length === 0 ? (
                <p className="t2">No papers yet.</p>
              ) : (
                <div className="list">
                  {exams.map((e) => {
                    const correct = e.itemIds.filter((id) => {
                      const ev = byId.get(e.evidenceIds[id] as string);
                      return ev && shownCorrect(ev);
                    }).length;
                    return (
                      <a className="row-item" key={e.id} href={href.examResult(e.id)}>
                        <span className="lead-ico">
                          <Icon name="exam" />
                        </span>
                        <div>
                          <b>
                            {e.title}: {correct} of {e.itemIds.length}
                          </b>
                          <div className="small t3">
                            {new Date(e.submittedAt ?? e.startedAt).toLocaleString()}
                          </div>
                        </div>
                        <Icon name="chev" size="sm" />
                      </a>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        </div>

        <aside className="stack">
          <section className="card pad subjects-snap" aria-labelledby="sj-h">
            <div className="section-head">
              <h2 id="sj-h">Your subjects</h2>
              <a className="btn btn-sm btn-ghost" href={href.subjects()}>
                Explore
              </a>
            </div>
            <ul className="subject-list">
              {subjects.map((s) => (
                <li key={s.subjectId} className={s.subjectId === subjectId ? 'cur' : ''}>
                  <span
                    className={`subj-mark tone-${subjectTone(subjects, s.subjectId)}`}
                    aria-hidden="true"
                  >
                    {(s.name ?? s.subjectId).slice(0, 1).toUpperCase()}
                  </span>
                  <div>
                    <b>{s.name ?? s.subjectId}</b>
                    <div className="small t3">
                      {s.available
                        ? `${s.lessonsDone} of ${s.lessons} lessons finished`
                        : 'Not downloaded yet'}
                    </div>
                  </div>
                  {s.subjectId === subjectId && <span className="pill sage">Current</span>}
                </li>
              ))}
            </ul>
          </section>
          <section className="card unit-snap" aria-labelledby="un-h">
            <div className="stack-sm">
              <p className="overline">{unit.subject.name}</p>
              <h3 id="un-h">{unit.title}</h3>
              <p className="small t3">
                {lessonsDone} of {unit.lessons.length} lessons finished · {counts.firm} of{' '}
                {counts.total} objectives mastered
              </p>
            </div>
            <div className="objs">
              {unit.objectives.map((o) => {
                const v = views.get(o.id);
                return (
                  <a
                    className="obj-line"
                    key={o.id}
                    href={href.progress()}
                    aria-label={`${o.id}: ${o.title}`}
                  >
                    <span className="code">{o.id}</span>
                    <Html as="span" html={o.titleHtml} />
                    {v && <StateBadge state={v.state} />}
                  </a>
                );
              })}
            </div>
            <a className="btn btn-sm" href={href.unit(unit.id)}>
              Open the unit
            </a>
          </section>
          <p className="small t3">
            You are using Chordially as a guest. Your progress is saved on this device and synced to
            your guest profile when you are online.
          </p>
        </aside>
      </div>
    </div>
  );
}
