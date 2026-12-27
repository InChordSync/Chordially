import { useEffect, useMemo } from 'react';
import { Html } from '../components/Html';
import { lessonSteps } from '../lib/lesson';
import { href } from '../lib/route';
import { groupSubjects } from '../lib/subjects';
import type { SubjectGroup } from '../lib/subjects';
import { useTheme } from '../lib/use-theme';
import { useApp } from '../state';
import { Icon } from '../ui/Icon';
import { SubjectArt } from '../ui/SubjectArt';
import { NotFound } from './Learn';
import { BuyPanel, Paywall } from './Purchase';

const units = (n: number) => (n === 1 ? '1 unit' : `${n} units`);
const lessons = (n: number) => (n === 1 ? '1 lesson' : `${n} lessons`);

function SubjectTile({ g }: { g: SubjectGroup }) {
  const theme = useTheme(g.subjectId);
  const titles = g.units.map((u) => u.unitTitle).filter(Boolean) as string[];
  const { commerce, accessOf } = useApp();
  const listed = commerce.catalog?.subjects.find((s) => s.subjectId === g.subjectId);
  const access = accessOf(g.subjectId);
  const price =
    access === 'owned'
      ? 'Owned'
      : access === 'locked'
        ? `${listed?.priceUsdc} USDC`
        : listed
          ? 'Free'
          : undefined;
  return (
    <li>
      <a className={`tile tone-${theme.hue}`} href={href.subject(g.subjectId)}>
        <span className="tile-plate" aria-hidden="true">
          <SubjectArt art={theme.art} />
        </span>
        <span className="tile-body">
          <span className="tile-name">
            {g.name}
            {g.demo && <span className="demo-tag">Demonstration</span>}
            {price && <span className="demo-tag">{price}</span>}
          </span>
          {g.available ? (
            <>
              <span className="tile-units">
                {titles.slice(0, 3).join(' · ')}
                {titles.length > 3 ? ` · +${titles.length - 3} more` : ''}
              </span>
              <span className="tile-foot">
                <span>
                  {units(g.units.length)} · {g.lessonsDone} of {lessons(g.lessons)} finished
                </span>
                <span className="tile-go">
                  {g.current ? 'Open' : g.started ? 'Continue' : 'Start'}
                  <span className="sr-only"> {g.name}</span>
                  <Icon name="arrow" size="sm" />
                </span>
              </span>
            </>
          ) : (
            <span className="tile-units">
              {access === 'locked'
                ? 'One purchase unlocks every unit, including future ones.'
                : 'Connect to the internet once to download this subject.'}
            </span>
          )}
        </span>
      </a>
    </li>
  );
}

/** Explore: every subject this app can open, each with the learner's own progress in it. */
export function Subjects() {
  const { subjects } = useApp();
  const groups = useMemo(() => groupSubjects(subjects), [subjects]);
  return (
    <div className="page">
      <header className="pagehead">
        <p className="eyebrow">Explore</p>
        <h1>Subjects</h1>
        <p className="lede">
          Choose what to learn. Each subject is made of units, each unit of short lessons, and each
          lesson ends in questions. Your progress is kept separately in every subject.
        </p>
      </header>
      <ul className="tiles" aria-label="Subjects">
        {groups.map((g) => (
          <SubjectTile key={g.subjectId} g={g} />
        ))}
      </ul>
      <p className="note-quiet">
        More subjects appear here when they are published. Nothing is listed before then.
      </p>
    </div>
  );
}

/** The route for a subject's own address: opens that subject, then shows its home. */
export function SubjectRoute({ subjectId }: { subjectId: string }) {
  const { subjects, subjectId: current, switchSubject, accessOf, pack } = useApp();
  const known = subjects.some((s) => s.subjectId === subjectId);
  // Paid and not bought, with no copy from when it was free: there is nothing to open.
  const locked =
    accessOf(subjectId) === 'locked' &&
    !subjects.some((s) => s.subjectId === subjectId && s.available);
  const open = subjectId === current && !!pack;
  useEffect(() => {
    if (known && !locked && !open) void switchSubject(subjectId).catch(() => undefined);
  }, [known, locked, open, subjectId, switchSubject]);
  if (!known)
    return <NotFound what="That subject" back={href.subjects()} backLabel="Browse subjects" />;
  if (locked) return <Paywall subjectId={subjectId} />;
  if (!open) return <SubjectLoading />;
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

/** A subject's home: its units and lessons, where the learner is, and what to do next. */
export function SubjectHome() {
  const { pack, learner, subjects, subjectId, unitId, accessOf } = useApp();
  const next = useNextLesson();
  const theme = useTheme(subjectId);
  const group = useMemo(
    () => groupSubjects(subjects).find((g) => g.subjectId === subjectId),
    [subjects, subjectId],
  );
  if (!pack || !group) return null;
  const unit = pack.unit;
  const hasExams = unit.examSets.length > 0;
  return (
    <div className={`page tone-${theme.hue}`}>
      <header className="subject-head">
        <div className="subject-id">
          <p className="eyebrow">Subject</p>
          <h1>
            {group.name}
            {group.demo && <span className="demo-tag">Demonstration</span>}
          </h1>
          <p className="lede">
            {units(group.units.length)} · {lessons(group.lessons)}
            {group.lessonsDone > 0 ? ` · ${group.lessonsDone} finished` : ''}
          </p>
          {group.demo && (
            <p className="note-quiet">
              This subject is demonstration content, written to show how Chordially presents a
              subject. It is not reviewed curriculum.
            </p>
          )}
        </div>
        <div className="subject-plate" aria-hidden="true">
          <SubjectArt art={theme.art} />
        </div>
      </header>

      {accessOf(subjectId) === 'locked' && (
        <>
          <p className="alert info" role="status">
            You are using the copy downloaded while this subject was free. Buy it to get updates and
            other units.
          </p>
          <BuyPanel subjectId={subjectId} />
        </>
      )}
      {accessOf(subjectId) === 'owned' && (
        <p className="note-quiet">
          You own this subject. <a href={href.account()}>See your receipt</a>
        </p>
      )}

      {next ? (
        <section className="band" aria-label="Continue learning">
          <div className="band-main">
            <p className="eyebrow">
              {next.resuming ? 'Pick up where you left off' : 'Your next lesson'}
            </p>
            <h2>{next.lesson.title}</h2>
            <p className="band-sub">
              {unit.title}
              {next.resuming
                ? ` · step ${next.step + 1} of ${next.steps}`
                : ` · ${next.steps} short steps`}
            </p>
          </div>
          <a className="btn btn-primary btn-lg" href={href.lesson(next.lesson.objectiveId)}>
            {next.resuming ? 'Continue lesson' : 'Start lesson'} <Icon name="arrow" size="sm" />
          </a>
        </section>
      ) : (
        <section className="band" aria-label="All lessons finished">
          <div className="band-main">
            <p className="eyebrow">All lessons in this unit finished</p>
            <h2>Practice keeps it fresh</h2>
            <p className="band-sub">Short sessions on any objective, or a timed paper.</p>
          </div>
          <a className="btn btn-primary btn-lg" href={href.practise()}>
            Practise <Icon name="arrow" size="sm" />
          </a>
        </section>
      )}

      <div className="cols">
        <section aria-labelledby="units-h" className="col-main">
          <h2 id="units-h" className="sec-title">
            Units
          </h2>
          <ol className="units">
            {group.units.map((u, i) => {
              const open = u.unitId === unitId;
              return (
                <li key={u.unitId} className="unit">
                  <div className="unit-head">
                    <span className="unit-num" aria-hidden="true">
                      {i + 1}
                    </span>
                    <div>
                      <h3>
                        <a href={href.unit(u.unitId)}>{u.unitTitle ?? u.unitId}</a>
                      </h3>
                      <p className="unit-meta">
                        {u.available
                          ? `${lessons(u.lessons)} · ${u.lessonsDone} finished`
                          : 'Connect once to download it'}
                      </p>
                    </div>
                  </div>
                  {open && (
                    <ol className="lesson-list">
                      {unit.lessons.map((l, n) => {
                        const st = lessonStatus(learner, l.objectiveId, next?.lesson.objectiveId);
                        const o = unit.objectives.find((x) => x.id === l.objectiveId);
                        return (
                          <li key={l.id}>
                            <a className={`lesson-row ${st}`} href={href.lesson(l.objectiveId)}>
                              <span className="lesson-mark" aria-hidden="true">
                                {st === 'done' ? <Icon name="check" size="sm" /> : n + 1}
                              </span>
                              <span className="lesson-text">
                                <span className="lesson-title">{l.title}</span>
                                {o && <Html as="span" className="lesson-obj" html={o.titleHtml} />}
                              </span>
                              <span className="lesson-state">
                                {st === 'done' ? 'Finished' : st === 'current' ? 'Next' : ''}
                              </span>
                            </a>
                          </li>
                        );
                      })}
                    </ol>
                  )}
                  {!open && u.available && (
                    <a className="btn btn-sm" href={href.unit(u.unitId)}>
                      Open unit
                    </a>
                  )}
                </li>
              );
            })}
          </ol>
        </section>
        <aside className="col-side" aria-label="Practise and review">
          <h2 className="sec-title">Practise</h2>
          <ul className="actions">
            <li>
              <a href={href.practise()}>
                <Icon name="practise" />
                <span>
                  <b>Practice questions</b>
                  <small>Short sessions on any objective in {unit.title}</small>
                </span>
              </a>
            </li>
            {hasExams && (
              <li>
                <a href={href.exam()}>
                  <Icon name="exam" />
                  <span>
                    <b>Timed paper</b>
                    <small>{unit.examSets[0]?.title}</small>
                  </span>
                </a>
              </li>
            )}
            <li>
              <a href={href.progress()}>
                <Icon name="grid" />
                <span>
                  <b>Your progress</b>
                  <small>Where each objective stands</small>
                </span>
              </a>
            </li>
          </ul>
        </aside>
      </div>
    </div>
  );
}
