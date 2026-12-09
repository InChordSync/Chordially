import { mark } from '@chordially/assessment-core';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { PackLesson } from '@chordially/contracts';
import { Feedback } from '../components/Feedback';
import { Html } from '../components/Html';
import { ItemView } from '../components/ItemView';
import { StateBadge } from '../components/StateBadge';
import { lessonSteps, parseExample } from '../lib/lesson';
import type { LessonStep } from '../lib/lesson';
import { href } from '../lib/route';
import { objectiveViews } from '../lib/view';
import { useApp } from '../state';
import type { AnswerOutcome } from '../state';
import { Icon } from '../ui/Icon';

/** Subjects and their units. Mathematics is the only subject in this release. */
export function LearnHome() {
  const { pack, learner } = useApp();
  if (!pack) return null;
  const lessons = pack.unit.lessons;
  const done = lessons.filter((l) => learner.lessons[l.objectiveId]?.completedAt).length;
  const resume = learner.lastLesson && !learner.lessons[learner.lastLesson]?.completedAt;
  return (
    <div className="stack-lg">
      <div className="page-head">
        <div>
          <h1>Learn</h1>
          <p className="t2">
            Short lessons with worked examples and quick checks. Pick up where you left off.
          </p>
        </div>
      </div>
      {resume && learner.lastLesson && <ContinueCard objectiveId={learner.lastLesson} />}
      <section aria-labelledby="subj-h">
        <div className="strand-head">
          <h2 id="subj-h">{pack.unit.subject.name}</h2>
          <span className="small t3">1 unit</span>
        </div>
        <div className="list boxed">
          <a className="unit-row" href={href.unit(pack.unit.id)}>
            <div>
              <b>{pack.unit.title}</b>
              <div className="meta">
                <span>{pack.unit.objectives.length} objectives</span>
                <span>
                  {done} of {lessons.length} lessons finished
                </span>
              </div>
            </div>
            <Icon name="chev" />
          </a>
        </div>
      </section>
    </div>
  );
}

export function ContinueCard({ objectiveId }: { objectiveId: string }) {
  const { pack, learner } = useApp();
  const lesson = pack?.unit.lessons.find((l) => l.objectiveId === objectiveId);
  if (!pack || !lesson) return null;
  const steps = lessonSteps(lesson);
  const p = learner.lessons[objectiveId];
  const at = Math.min(p?.step ?? 0, steps.length - 1);
  return (
    <section className="focus-panel" aria-label="Continue learning">
      <div className="stack">
        <p className="kind">Pick up where you left off</p>
        <h2>{lesson.title}</h2>
        <p className="t2">
          You were on step {at + 1} of {steps.length}: {steps[at]?.title}.
        </p>
        <div className="progress-line">
          <StepBar total={steps.length} done={p?.stepsDone.length ?? 0} now={at} />
          Step {at + 1} of {steps.length}
        </div>
        <div className="row">
          <a className="btn btn-primary btn-lg" href={href.lesson(objectiveId)}>
            Continue lesson <Icon name="arrow" size="sm" />
          </a>
        </div>
      </div>
    </section>
  );
}

function StepBar({ total, done, now }: { total: number; done: number; now: number }) {
  return (
    <span className="segs" role="img" aria-label={`${done} of ${total} steps finished`}>
      {Array.from({ length: total }, (_, i) => (
        <span key={i} className={i < done ? 'done' : i === now ? 'now' : ''} />
      ))}
    </span>
  );
}

/** A unit's objectives, with where the learner stands in each lesson and in mastery. */
export function UnitView({ unitId }: { unitId: string }) {
  const { pack, learner, server, local, evidence } = useApp();
  if (!pack) return null;
  if (pack.unit.id !== unitId)
    return <NotFound what="That unit" back={href.learn()} backLabel="Back to Learn" />;
  const views = objectiveViews(pack, server, local, evidence);
  const lessons = new Map(pack.unit.lessons.map((l) => [l.objectiveId, l]));
  const finished = pack.unit.lessons.filter(
    (l) => learner.lessons[l.objectiveId]?.completedAt,
  ).length;
  const next =
    pack.unit.objectives.find((o) => lessons.has(o.id) && !learner.lessons[o.id]?.completedAt)
      ?.id ?? pack.unit.objectives[0]?.id;
  const resume = learner.lastLesson && !learner.lessons[learner.lastLesson]?.completedAt;
  return (
    <div className="stack-lg">
      <div className="hero-line">
        <div className="stack-sm">
          <p className="overline">{pack.unit.subject.name}</p>
          <h1>{pack.unit.title}</h1>
          <div className="facts">
            <div>
              <b>{pack.unit.objectives.length}</b>
              <span>objectives</span>
            </div>
            <div>
              <b>
                {finished} of {pack.unit.lessons.length}
              </b>
              <span>lessons finished</span>
            </div>
          </div>
        </div>
        {next && (
          <a
            className="btn btn-primary btn-lg"
            href={href.lesson(resume && learner.lastLesson ? learner.lastLesson : next)}
          >
            {resume ? 'Continue learning' : finished === 0 ? 'Start learning' : 'Next lesson'}
          </a>
        )}
      </div>
      <section aria-labelledby="obj-h">
        <h2 id="obj-h" className="sr-only">
          Objectives
        </h2>
        <div className="list">
          {pack.unit.objectives.map((o) => {
            const lesson = lessons.get(o.id);
            const p = learner.lessons[o.id];
            const steps = lesson ? lessonSteps(lesson) : [];
            const v = views.get(o.id);
            const lessonText = !lesson
              ? 'No lesson yet'
              : p?.completedAt
                ? 'Lesson finished'
                : p
                  ? `Lesson in progress, step ${Math.min(p.step, steps.length - 1) + 1} of ${steps.length}`
                  : 'Lesson not started';
            return (
              <div className="topic-row" key={o.id}>
                <span className="code">{o.id}</span>
                <div>
                  <b>
                    <Html as="span" html={o.titleHtml} />
                  </b>
                  <div className="small t3">
                    {lessonText}
                    {o.extension ? ' · Extension topic' : ''}
                  </div>
                </div>
                {v && <StateBadge state={v.state} />}
                <div className="acts">
                  {lesson && (
                    <a className="btn btn-sm" href={href.lesson(o.id)}>
                      {p?.completedAt ? 'Review lesson' : p ? 'Continue' : 'Start lesson'}
                      <span className="sr-only"> {o.id}</span>
                    </a>
                  )}
                  <a className="btn btn-sm btn-ghost" href={href.practise(o.id)}>
                    Practise<span className="sr-only"> {o.id}</span>
                  </a>
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}

export function NotFound({
  what,
  back,
  backLabel,
}: {
  what: string;
  back: string;
  backLabel: string;
}) {
  return (
    <div className="state" role="alert">
      <h3>{what} could not be found</h3>
      <p className="t2">It may have moved in a newer version of the content.</p>
      <a className="btn" href={back}>
        {backLabel}
      </a>
    </div>
  );
}

/** One lesson, a step at a time. The step the learner is on is saved, so a lesson resumes where it was left. */
export function Lesson({ objectiveId }: { objectiveId: string }) {
  const { pack, learner, updateLearner } = useApp();
  const lesson = pack?.unit.lessons.find((l) => l.objectiveId === objectiveId);
  const steps = useMemo(() => (lesson ? lessonSteps(lesson) : []), [lesson]);
  const saved = learner.lessons[objectiveId];
  const [step, setStep] = useState(() => Math.min(saved?.step ?? 0, Math.max(steps.length - 1, 0)));
  const heading = useRef<HTMLHeadingElement>(null);
  const first = useRef(true);

  // Record the visit so "Continue learning" knows where the learner is.
  useEffect(() => {
    if (!lesson) return;
    updateLearner((s) => {
      const prev = s.lessons[objectiveId];
      return {
        ...s,
        lastLesson: objectiveId,
        lessons: {
          ...s.lessons,
          [objectiveId]: {
            stepsDone: prev?.stepsDone ?? [],
            step,
            checkpoints: prev?.checkpoints ?? {},
            ...(prev?.completedAt ? { completedAt: prev.completedAt } : {}),
            updatedAt: Date.now(),
          },
        },
      };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [objectiveId, step, lesson?.id]);

  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    heading.current?.focus();
    window.scrollTo(0, 0);
  }, [step]);

  if (!pack || !lesson)
    return <NotFound what="That lesson" back={href.learn()} backLabel="Back to Learn" />;
  if (steps.length === 0)
    return (
      <NotFound
        what="This lesson has no content yet. It"
        back={href.unit(pack.unit.id)}
        backLabel="Back to the unit"
      />
    );

  const here = steps[step] as LessonStep;
  const done = new Set(saved?.stepsDone ?? []);
  const checkIds = lesson.checkItemIds;
  const answered = checkIds.filter((id) => saved?.checkpoints[id]);
  const checksComplete = answered.length === checkIds.length;
  const last = step === steps.length - 1;
  const finished = !!saved?.completedAt;

  const mark_ = (id: string) =>
    updateLearner((s) => {
      const prev = s.lessons[objectiveId];
      if (!prev || prev.stepsDone.includes(id)) return s;
      return {
        ...s,
        lessons: { ...s.lessons, [objectiveId]: { ...prev, stepsDone: [...prev.stepsDone, id] } },
      };
    });
  const go = (n: number) => {
    mark_(here.id);
    setStep(Math.max(0, Math.min(steps.length - 1, n)));
  };
  const finish = () => {
    mark_(here.id);
    updateLearner((s) => {
      const prev = s.lessons[objectiveId];
      if (!prev) return s;
      return {
        ...s,
        lessons: {
          ...s.lessons,
          [objectiveId]: {
            ...prev,
            completedAt: prev.completedAt ?? Date.now(),
            updatedAt: Date.now(),
          },
        },
      };
    });
  };
  const nextObjective =
    pack.unit.lessons[pack.unit.lessons.findIndex((l) => l.id === lesson.id) + 1];

  return (
    <>
      <header className="topbar">
        <a
          className="btn btn-ghost btn-sm btn-icon"
          href={href.unit(pack.unit.id)}
          aria-label="Back to unit"
        >
          <Icon name="x" />
        </a>
        <nav className="crumbs" aria-label="Breadcrumb">
          <span className="crumb-pair">
            <a href={href.unit(pack.unit.id)}>{pack.unit.title}</a>
            <span className="sep" aria-hidden="true">
              /
            </span>
          </span>
          <b>
            {lesson.objectiveId} {lesson.title}
          </b>
        </nav>
        <span className="grow" />
        <span className="small t3 num hide-s">
          Step {step + 1} of {steps.length}
        </span>
        <StepBar total={steps.length} done={done.size} now={step} />
      </header>
      <div className="focus-main">
        <div className="lesson">
          <nav className="toc" aria-label="Lesson steps">
            <p
              className="overline"
              style={{ marginBottom: 'var(--s-2)', paddingLeft: 'var(--s-2)' }}
            >
              In this lesson
            </p>
            {steps.map((s, i) => (
              <a
                key={s.id}
                href={`#/learn/${objectiveId}`}
                className={done.has(s.id) ? 'done' : ''}
                aria-current={i === step ? 'step' : undefined}
                onClick={(e) => {
                  e.preventDefault();
                  go(i);
                }}
              >
                <span className="dot">{done.has(s.id) && <Icon name="check" size="sm" />}</span>
                {s.title}
              </a>
            ))}
          </nav>
          <article className="reading">
            <div className="stack-sm">
              <div className="eyebrow-line">
                <span className="kind">{lesson.objectiveId}</span>
                <span>
                  Step {step + 1} of {steps.length}
                </span>
              </div>
              <h1 ref={heading} tabIndex={-1}>
                {step === 0 ? lesson.title : here.title}
              </h1>
            </div>
            <StepBody
              step={here}
              lesson={lesson}
              onJump={(id) => {
                const i = steps.findIndex((s) => s.id === id);
                if (i >= 0) go(i);
              }}
            />
            {last && (
              <div className="complete">
                {finished ? (
                  <>
                    <b>Lesson finished</b>
                    <span className="t2">
                      Well done. Practise it, or move on to the next lesson.
                    </span>
                    <div className="rowwrap">
                      <a className="btn btn-primary" href={href.practise(objectiveId)}>
                        Practise {objectiveId}
                      </a>
                      {nextObjective && (
                        <a className="btn" href={href.lesson(nextObjective.objectiveId)}>
                          Next lesson: {nextObjective.title}
                        </a>
                      )}
                      <a className="btn btn-ghost" href={href.unit(pack.unit.id)}>
                        Back to the unit
                      </a>
                    </div>
                  </>
                ) : (
                  <>
                    <b>Finish this lesson</b>
                    <span className="t2">
                      {checksComplete
                        ? 'Your place is saved. Finishing marks the lesson done.'
                        : `Answer the ${checkIds.length === 1 ? 'check' : `${checkIds.length} checks`} in “Check your understanding” first (${answered.length} of ${checkIds.length} answered).`}
                    </span>
                    <div>
                      <button
                        type="button"
                        className="btn btn-primary"
                        disabled={!checksComplete}
                        onClick={finish}
                      >
                        Finish lesson
                      </button>
                    </div>
                  </>
                )}
              </div>
            )}
          </article>
        </div>
      </div>
      <div className="foot-bar">
        <button
          type="button"
          className="btn btn-ghost"
          disabled={step === 0}
          onClick={() => go(step - 1)}
        >
          <Icon name="back" size="sm" /> Back
        </button>
        <span className="mid">
          {here.title} · {step + 1} of {steps.length}
        </span>
        <div className="end">
          <button
            type="button"
            className="btn btn-primary"
            disabled={last}
            onClick={() => go(step + 1)}
          >
            Continue <Icon name="arrow" size="sm" />
          </button>
        </div>
      </div>
    </>
  );
}

function StepBody({
  step,
  lesson,
  onJump,
}: {
  step: LessonStep;
  lesson: PackLesson;
  onJump(id: string): void;
}) {
  if (step.kind === 'section') return <Html html={step.html} />;
  if (step.kind === 'example') {
    const w = lesson.workedExamples.find((x) => x.id === step.exampleId);
    return w ? <WorkedExample key={w.id} example={w} /> : null;
  }
  if (step.kind === 'watch')
    return (
      <div className="stack">
        <p className="t2">The mistakes that come up most often with this idea.</p>
        {lesson.watchOutFor.map((m) => (
          <div className="note caution" key={m.id}>
            <span className="kind">Common slip</span>
            <p>{m.label}</p>
          </div>
        ))}
      </div>
    );
  return <Checkpoints lesson={lesson} onJump={onJump} />;
}

/** A worked example. Full examples reveal one step at a time; the "your turn" example is tried first, then checked. */
function WorkedExample({ example }: { example: PackLesson['workedExamples'][number] }) {
  const parsed = useMemo(() => parseExample(example.answeredHtml), [example.answeredHtml]);
  const [shown, setShown] = useState(example.faded ? 0 : 1);
  const [tried, setTried] = useState(false);
  const total = parsed.steps.length;
  const allShown = shown >= total;
  return (
    <section className="worked" aria-label={`Worked example ${example.id}`}>
      <div className="worked-head">
        <div className="title">
          <span className="kind">{example.faded ? 'Your turn' : 'Worked example'}</span>
        </div>
        <span className="small t3 num">
          {example.faded && !tried
            ? 'Try it first'
            : `${Math.min(shown, total)} of ${total} steps shown`}
        </span>
      </div>
      {example.faded && !tried ? (
        <div className="stack">
          <Html html={example.promptHtml} />
          <div className="reveal">
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                setTried(true);
                setShown(1);
              }}
            >
              <Icon name="eye" size="sm" /> I have tried it: show the steps
            </button>
            <span className="small t3">Have a go on paper before you look.</span>
          </div>
        </div>
      ) : (
        <>
          {parsed.statement && <Html html={parsed.statement} />}
          {parsed.steps.slice(0, shown).map((h, i) => (
            <div className={`wstep ${i === shown - 1 && !allShown ? 'cur' : 'done'}`} key={i}>
              <span className="n">{i + 1}</span>
              <Html html={h} />
            </div>
          ))}
          {allShown && parsed.conclusion && <Html html={parsed.conclusion} />}
          {!allShown && (
            <div className="reveal">
              <button type="button" className="btn btn-sm" onClick={() => setShown((n) => n + 1)}>
                <Icon name="eye" size="sm" /> Show step {shown + 1}
              </button>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={() => setShown(total)}
              >
                Show all steps
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}

function Checkpoints({ lesson, onJump }: { lesson: PackLesson; onJump(id: string): void }) {
  const { keys } = useApp();
  return (
    <div className="stack-lg">
      <p className="t2">
        These checks help you learn. They do not count towards Mastered; use Practise for that.
      </p>
      {!keys && (
        <p className="alert warn" role="alert">
          <Icon name="alert" />
          <span>
            Answer keys are not on this device yet. Connect once to download them, then check your
            answers.
          </span>
        </p>
      )}
      {lesson.checkItemIds.map((id, n) => (
        <Checkpoint key={id} itemId={id} number={n + 1} lesson={lesson} onJump={onJump} />
      ))}
    </div>
  );
}

function Checkpoint({
  itemId,
  number,
  lesson,
  onJump,
}: {
  itemId: string;
  number: number;
  lesson: PackLesson;
  onJump(id: string): void;
}) {
  const { pack, keys, evidence, record, learner, updateLearner } = useApp();
  const item = pack?.items.get(itemId);
  const key = keys?.get(itemId);
  const saved = learner.lessons[lesson.objectiveId]?.checkpoints[itemId];
  const earlier = saved ? evidence.find((e) => e.evidenceId === saved) : undefined;
  const [value, setValue] = useState('');
  const [fresh, setFresh] = useState<AnswerOutcome>();
  const [hint, setHint] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [error, setError] = useState<string>();
  const shownAt = useRef(Date.now());
  if (!pack || !item) return null;

  // An answer given earlier is shown again (marked afresh from the key) so a resumed lesson looks as it was left.
  const outcome: (AnswerOutcome & { response: string }) | undefined =
    fresh && fresh.recognised
      ? { ...fresh, response: value }
      : earlier && key && !retrying
        ? { ...mark(key, earlier.response), key, response: earlier.response }
        : undefined;
  const answered = !!outcome?.recognised;
  const submit = async () => {
    try {
      const out = await record({
        itemId,
        response: value,
        mode: 'learn',
        // A second go after seeing the explanation, or after a hint, is practice and not an independent answer.
        assisted: hint || retrying || !!earlier,
        guessed: false,
        presentedAt: shownAt.current,
      });
      setFresh(out);
      setError(undefined);
      if (out.recognised && out.evidenceId) {
        const evidenceId = out.evidenceId;
        updateLearner((s) => {
          const prev = s.lessons[lesson.objectiveId];
          if (!prev) return s;
          return {
            ...s,
            lessons: {
              ...s.lessons,
              [lesson.objectiveId]: {
                ...prev,
                checkpoints: { ...prev.checkpoints, [itemId]: evidenceId },
              },
            },
          };
        });
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save your answer');
    }
  };
  const hintSteps = lesson.workedExamples.filter((w) => !w.faded)[0];
  const response = outcome?.response ?? value;
  return (
    <form
      className="checkpoint"
      aria-label={`Check ${number}`}
      onSubmit={(e) => {
        e.preventDefault();
        if (!answered && value.trim()) void submit();
      }}
    >
      <ItemView
        item={item}
        value={answered ? response : value}
        onChange={setValue}
        disabled={answered}
        label={`Check ${number}`}
        feedback={
          answered && outcome?.key.responseType === 'multiple_choice'
            ? { chosenId: response, correctId: outcome.key.correctChoiceId }
            : undefined
        }
      />
      {!answered && (
        <div className="stack-sm">
          <div className="rowwrap">
            <button type="submit" className="btn btn-primary" disabled={!value.trim() || !key}>
              Check
            </button>
            {!hint && (
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => setHint(true)}>
                <Icon name="bulb" size="sm" /> Hint
              </button>
            )}
          </div>
          {hint && (
            <div className="hints">
              <div className="hint-line">
                <span className="kind">Hint</span>
                <span>
                  Look back at the worked example
                  {hintSteps ? ` ${hintSteps.id}` : ''} and match its steps to this question.{' '}
                  {hintSteps && (
                    <button
                      type="button"
                      className="link-btn"
                      onClick={() => onJump(`w:${hintSteps.id}`)}
                    >
                      Open the example
                    </button>
                  )}
                </span>
              </div>
            </div>
          )}
        </div>
      )}
      {fresh && !fresh.recognised && (
        <p className="error-text" role="alert">
          That does not look like a number. Try something like 3, -2.5 or 3/4.
        </p>
      )}
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      {answered && outcome && (
        <>
          <Feedback
            correct={outcome.correct}
            chosenId={response}
            answerKey={outcome.key}
            {...(outcome.misconceptionId
              ? {
                  misconceptionLabel:
                    pack.unit.misconceptions.find((m) => m.id === outcome.misconceptionId)?.label ??
                    '',
                }
              : {})}
          />
          {!outcome.correct && (
            <div>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  setFresh(undefined);
                  setValue('');
                  setRetrying(true);
                  shownAt.current = Date.now();
                }}
              >
                <Icon name="undo" size="sm" /> Try again
              </button>
            </div>
          )}
        </>
      )}
    </form>
  );
}
