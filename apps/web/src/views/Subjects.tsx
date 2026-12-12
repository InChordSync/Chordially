import { useEffect, useMemo } from 'react';
import { Html } from '../components/Html';
import { lessonSteps } from '../lib/lesson';
import { suggest } from '../lib/recommend';
import { href } from '../lib/route';
import { subjectTone } from '../lib/subjects';
import type { SubjectSummary } from '../lib/subjects';
import { isFirm, objectiveViews } from '../lib/view';
import type { ObjectiveView } from '../lib/view';
import { useApp } from '../state';
import { Icon } from '../ui/Icon';
import { NotFound } from './Learn';

const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) : 0);

/** Explore: every subject this app can open, each with the learner's own progress in it. */
export function Subjects() {
  const { subjects, switching, switchSubject } = useApp();
  const open = async (s: SubjectSummary) => {
    if (!s.current) await switchSubject(s.subjectId).catch(() => undefined);
    window.location.hash = href.learn();
  };
  return (
    <div className="stack-lg">
      <div className="page-head">
        <div>
          <p className="eyebrow">Explore</p>
          <h1>Subjects</h1>
          <p className="t2">
            Choose what to learn. Each subject keeps its own lessons and progress.
          </p>
        </div>
      </div>
      <ul className="subject-grid" aria-label="Subjects">
        {subjects.map((s) => (
          <li key={s.subjectId}>
            <article className={`card subject-card tone-${subjectTone(subjects, s.subjectId)}`}>
              <div className="subject-card-top">
                <span
                  className={`subj-mark lg tone-${subjectTone(subjects, s.subjectId)}`}
                  aria-hidden="true"
                >
                  {(s.name ?? s.subjectId).slice(0, 1).toUpperCase()}
                </span>
                {s.current && <span className="pill sage">Current subject</span>}
              </div>
              <h2>{s.name ?? s.subjectId}</h2>
              {s.available ? (
                <>
                  <p className="t2">{s.unitTitle}</p>
                  <div className="stack-sm">
                    <div
                      className="meter"
                      role="img"
                      aria-label={`${s.lessonsDone} of ${s.lessons} lessons finished`}
                    >
                      <span style={{ width: `${pct(s.lessonsDone, s.lessons)}%` }} />
                    </div>
                    <p className="small t3">
                      {s.lessonsDone} of {s.lessons} lessons finished · {s.mastered} of{' '}
                      {s.objectives} objectives mastered
                    </p>
                  </div>
                </>
              ) : (
                <p className="t2">Connect to the internet once to download this subject.</p>
              )}
              <div className="row">
                <button
                  type="button"
                  className={`btn ${s.current ? 'btn-primary' : ''}`}
                  disabled={!s.available || switching}
                  onClick={() => void open(s)}
                >
                  {s.current ? 'Open' : s.started ? 'Switch and continue' : 'Start'}{' '}
                  <span className="sr-only">{s.name ?? s.subjectId}</span>
                  <Icon name="arrow" size="sm" />
                </button>
              </div>
            </article>
          </li>
        ))}
        <li>
          <div className="empty subject-soon">
            <span className="art" aria-hidden="true">
              <Icon name="compass" />
            </span>
            <h3>More subjects, when they are ready</h3>
            <p>A subject appears here once it has been published. Nothing is listed until then.</p>
          </div>
        </li>
      </ul>
    </div>
  );
}

/** The route for a subject's own address: opens that subject, then shows its home. */
export function SubjectRoute({ subjectId }: { subjectId: string }) {
  const { subjects, subjectId: current, switchSubject } = useApp();
  const known = subjects.some((s) => s.subjectId === subjectId);
  useEffect(() => {
    if (known && subjectId !== current) void switchSubject(subjectId).catch(() => undefined);
  }, [known, subjectId, current, switchSubject]);
  if (!known)
    return <NotFound what="That subject" back={href.subjects()} backLabel="Browse subjects" />;
  if (subjectId !== current) return <SubjectLoading />;
  return <SubjectHome />;
}

function SubjectLoading() {
  return (
    <div className="empty" role="status" aria-live="polite">
      <span className="spinner" aria-hidden="true" />
      <h3>Opening subject…</h3>
    </div>
  );
}

/** One lesson's place on the path. */
export type LessonStatus = 'done' | 'current' | 'open';

export function lessonStatus(
  learner: ReturnType<typeof useApp>['learner'],
  objectiveId: string,
  nextId: string | undefined,
): LessonStatus {
  if (learner.lessons[objectiveId]?.completedAt) return 'done';
  return objectiveId === nextId ? 'current' : 'open';
}

/** The lesson the learner should do next: where they left off, else the first one not finished. */
export function useNextLesson() {
  const { pack, learner } = useApp();
  return useMemo(() => {
    if (!pack) return undefined;
    const lessons = pack.unit.lessons;
    const left = learner.lastLesson
      ? lessons.find(
          (l) =>
            l.objectiveId === learner.lastLesson && !learner.lessons[l.objectiveId]?.completedAt,
        )
      : undefined;
    const lesson = left ?? lessons.find((l) => !learner.lessons[l.objectiveId]?.completedAt);
    if (!lesson) return undefined;
    const steps = lessonSteps(lesson);
    const p = learner.lessons[lesson.objectiveId];
    return {
      lesson,
      resuming: !!left && !!p,
      step: Math.min(p?.step ?? 0, Math.max(steps.length - 1, 0)),
      steps: steps.length,
    };
  }, [pack, learner]);
}

/** A subject's home: where the learner is, what is next, and its units. */
export function SubjectHome() {
  const { pack, learner, server, local, evidence, subjects, subjectId } = useApp();
  const next = useNextLesson();
  const views = useMemo(
    () => (pack ? objectiveViews(pack, server, local, evidence) : new Map<string, ObjectiveView>()),
    [pack, server, local, evidence],
  );
  if (!pack) return null;
  const unit = pack.unit;
  const done = unit.lessons.filter((l) => learner.lessons[l.objectiveId]?.completedAt).length;
  const mastered = [...views.values()].filter(isFirm).length;
  const activity = suggest(unit, views, learner, 3).filter((s) => s.kind !== 'learn')[0];
  const tone = subjectTone(subjects, subjectId);
  return (
    <div className="stack-lg">
      <div className="page-head">
        <div className="subject-title">
          <span className={`subj-mark lg tone-${tone}`} aria-hidden="true">
            {unit.subject.name.slice(0, 1).toUpperCase()}
          </span>
          <div>
            <p className="eyebrow">Subject</p>
            <h1>{unit.subject.name}</h1>
          </div>
        </div>
        <a className="btn" href={href.subjects()}>
          <Icon name="compass" size="sm" /> All subjects
        </a>
      </div>

      {next ? (
        <section className="hero-card" aria-label="Continue learning">
          <div className="stack">
            <p className="eyebrow">
              {next.resuming ? 'Pick up where you left off' : 'Your next lesson'}
            </p>
            <h2 className="hero-title">
              <Html
                as="span"
                html={
                  unit.objectives.find((o) => o.id === next.lesson.objectiveId)?.titleHtml ??
                  next.lesson.title
                }
              />
            </h2>
            <p className="t2">
              {next.resuming
                ? `You were on step ${next.step + 1} of ${next.steps}.`
                : 'A short lesson with worked examples and quick checks.'}
            </p>
            <div className="row">
              <a className="btn btn-primary btn-lg" href={href.lesson(next.lesson.objectiveId)}>
                {next.resuming ? 'Continue lesson' : 'Start the lesson'}{' '}
                <Icon name="arrow" size="sm" />
              </a>
              {activity && (
                <a className="btn btn-lg" href={activity.href}>
                  {activity.kind === 'review' ? 'Review' : 'Practise'}
                </a>
              )}
            </div>
          </div>
        </section>
      ) : (
        <section className="hero-card" aria-label="All lessons finished">
          <div className="stack">
            <p className="eyebrow">All lessons finished</p>
            <h2 className="hero-title">Keep it fresh with practice</h2>
            <p className="t2">
              Practice and mock papers are what turn a lesson into something you can use.
            </p>
            <div className="row">
              <a className="btn btn-primary btn-lg" href={href.practise()}>
                Practise <Icon name="arrow" size="sm" />
              </a>
              <a className="btn btn-lg" href={href.exam()}>
                Exam prep
              </a>
            </div>
          </div>
        </section>
      )}

      <section aria-labelledby="units-h" className="stack">
        <div className="section-head">
          <h2 id="units-h">Units</h2>
          <span className="small t3">
            {done} of {unit.lessons.length} lessons · {mastered} of {unit.objectives.length}{' '}
            mastered
          </span>
        </div>
        <article className="card unit-card">
          <div className="unit-card-head">
            <div>
              <h3>
                <a href={href.unit(unit.id)}>{unit.title}</a>
              </h3>
              <p className="small t3">
                {unit.objectives.length} objectives · {unit.lessons.length} lessons
              </p>
            </div>
            <a className="btn btn-sm" href={href.unit(unit.id)}>
              Open the unit
            </a>
          </div>
          <div
            className="meter"
            role="img"
            aria-label={`${done} of ${unit.lessons.length} lessons finished`}
          >
            <span style={{ width: `${pct(done, unit.lessons.length)}%` }} />
          </div>
          <ol className="path-dots" aria-label="Lessons in this unit">
            {unit.lessons.map((l) => {
              const st = lessonStatus(learner, l.objectiveId, next?.lesson.objectiveId);
              return (
                <li key={l.id}>
                  <a
                    href={href.lesson(l.objectiveId)}
                    className={`dot-node ${st}`}
                    aria-label={`${l.objectiveId}: ${l.title}, ${st === 'done' ? 'finished' : st === 'current' ? 'next' : 'not started'}`}
                  >
                    {st === 'done' ? <Icon name="check" size="sm" /> : l.objectiveId}
                  </a>
                </li>
              );
            })}
          </ol>
        </article>
      </section>

      <section aria-labelledby="go-h" className="stack">
        <h2 id="go-h">Keep going</h2>
        <div className="grid-3">
          <a className="card link pad quick tint-sky" href={href.practise()}>
            <Icon name="practise" />
            <b>Practise</b>
            <span className="small t2">Short sessions on any objective.</span>
          </a>
          <a className="card link pad quick tint-lav" href={href.exam()}>
            <Icon name="exam" />
            <b>Exam prep</b>
            <span className="small t2">Timed mock papers.</span>
          </a>
          <a className="card link pad quick tint-peach" href={href.progress()}>
            <Icon name="grid" />
            <b>Progress</b>
            <span className="small t2">Where each objective stands.</span>
          </a>
        </div>
      </section>
    </div>
  );
}
