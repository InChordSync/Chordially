import { mark } from '@chordially/assessment-core';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Html } from '../components/Html';
import { ItemView } from '../components/ItemView';
import {
  buildCustomPaper,
  CUSTOM_SIZES,
  formatClock,
  hasAnswer,
  MINUTES_PER_QUESTION,
  remainingMs,
  tally,
} from '../lib/exam';
import { activeExam, shownCorrect, standingOf, STANDING_LABEL } from '../lib/learner';
import type { ExamSession } from '../lib/learner';
import { href } from '../lib/route';
import { useApp } from '../state';
import { KeysNotice } from '../components/KeysNotice';
import { Modal } from '../components/Modal';
import { Icon } from '../ui/Icon';
import { NotFound } from './Learn';

export function ExamPrep({ resultId }: { resultId?: string }) {
  const { learner } = useApp();
  if (resultId) return <ExamResults sessionId={resultId} />;
  const active = activeExam(learner);
  if (active) return <ExamRun key={active.id} sessionId={active.id} />;
  return <ExamSetup />;
}

/** Exam prep stands alone: it needs no lesson and no practice first. Nothing about answers is shown before the end. */
function ExamSetup() {
  const { pack, keys, learner, evidence, updateLearner } = useApp();
  const [custom, setCustom] = useState<string[]>([]);
  const [count, setCount] = useState<number>(10);
  if (!pack) return null;
  const set = pack.unit.examSets[0];
  const objectives = pack.unit.objectives;
  const available = [...pack.items.values()].filter(
    (i) => i.bank === 'main' && custom.includes(i.objectiveId),
  ).length;
  const length = Math.min(count, available);

  const begin = (partial: Pick<ExamSession, 'setId' | 'title' | 'itemIds' | 'durationMs'>) => {
    const id = crypto.randomUUID();
    const exam: ExamSession = {
      id,
      ...partial,
      startedAt: Date.now(),
      index: 0,
      answers: {},
      flags: [],
      touched: {},
      evidenceIds: Object.fromEntries(partial.itemIds.map((i) => [i, crypto.randomUUID()])),
      status: 'active',
      packVersion: pack.manifest.packVersion,
      contentHash: pack.manifest.contentHash,
    };
    updateLearner((s) => ({ ...s, exams: [exam, ...s.exams].slice(0, 50) }));
  };
  const past = learner.exams.filter((e) => e.status === 'submitted').slice(0, 8);
  const byId = new Map(evidence.map((e) => [e.evidenceId, e]));

  return (
    <div className="stack-lg">
      <div className="page-head">
        <div>
          <h1>Exam prep</h1>
          <p className="t2">
            Sit a timed practice paper. You get no feedback until you submit, and nothing is marked
            until then. These are practice papers, not official examination papers.
          </p>
        </div>
      </div>
      <KeysNotice then="start a paper" />
      <div className="grid-2">
        {set && (
          <section className="card session-card" aria-labelledby="mock-h">
            <p className="kind">Mock paper</p>
            <h2 id="mock-h">{set.title}</h2>
            <p className="t2">
              {set.itemIds.length} questions across {pack.unit.objectives.length} objectives ·{' '}
              {set.durationMinutes} minutes.
            </p>
            <div>
              <button
                type="button"
                className="btn btn-primary btn-lg"
                disabled={!keys}
                onClick={() =>
                  begin({
                    setId: set.id,
                    title: set.title,
                    itemIds: set.itemIds,
                    durationMs: set.durationMinutes * 60_000,
                  })
                }
              >
                Start mock paper
              </button>
            </div>
          </section>
        )}
        <section className="card session-card" aria-labelledby="custom-h">
          <p className="kind">Custom paper</p>
          <h2 id="custom-h">Choose objectives</h2>
          <fieldset className="field" style={{ border: 0, padding: 0 }}>
            <legend className="label">Objectives to include</legend>
            <div className="chips">
              {objectives.map((o) => (
                <button
                  type="button"
                  key={o.id}
                  className="chip"
                  aria-pressed={custom.includes(o.id)}
                  onClick={() =>
                    setCustom((c) =>
                      c.includes(o.id) ? c.filter((x) => x !== o.id) : [...c, o.id],
                    )
                  }
                >
                  {o.id}
                </button>
              ))}
            </div>
          </fieldset>
          <fieldset className="field" style={{ border: 0, padding: 0 }}>
            <legend className="label">Number of questions</legend>
            <div className="segmented">
              {CUSTOM_SIZES.map((n) => (
                <button
                  type="button"
                  key={n}
                  aria-pressed={count === n}
                  onClick={() => setCount(n)}
                >
                  {n}
                </button>
              ))}
            </div>
          </fieldset>
          <p className="muted-note" role="status">
            {custom.length === 0
              ? 'Pick at least one objective.'
              : `${length} question${length === 1 ? '' : 's'}, ${Math.round(length * MINUTES_PER_QUESTION)} minutes.`}
          </p>
          <div>
            <button
              type="button"
              className="btn btn-primary btn-lg"
              disabled={!keys || length === 0}
              onClick={() => {
                const id = crypto.randomUUID();
                begin({
                  setId: `custom:${[...custom].sort().join('+')}`,
                  title: `Custom paper: ${[...custom].sort().join(', ')}`,
                  itemIds: buildCustomPaper(pack, [...custom].sort(), length, id),
                  durationMs: Math.round(length * MINUTES_PER_QUESTION * 60_000),
                });
              }}
            >
              Start custom paper
            </button>
          </div>
        </section>
      </div>
      <section aria-labelledby="how-h">
        <h2 id="how-h">How it works</h2>
        <ul className="plain stack-sm">
          <li>Move between questions freely, and flag any you want to come back to.</li>
          <li>
            Your answers are saved as you go, so a refresh or a lost connection does not lose them.
          </li>
          <li>
            The clock keeps running if you leave. When time is up, your answers are submitted for
            you.
          </li>
        </ul>
      </section>
      {past.length > 0 && (
        <section aria-labelledby="hist-h">
          <div className="section-head">
            <h2 id="hist-h">Past papers</h2>
          </div>
          <div className="list">
            {past.map((e) => {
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
        </section>
      )}
    </div>
  );
}

/** A sitting under way. Every change is saved at once; the clock runs from the saved start, so it survives a refresh. */
function ExamRun({ sessionId }: { sessionId: string }) {
  const { pack, record, learner, updateLearner } = useApp();
  const exam = learner.exams.find((e) => e.id === sessionId) as ExamSession;
  const [now, setNow] = useState(() => Date.now());
  const [confirming, setConfirming] = useState(false);
  const [palette, setPalette] = useState(false);
  const [error, setError] = useState<string>();
  const [announce, setAnnounce] = useState('');
  const submitting = useRef(false);
  const said = useRef<Set<number>>(new Set());

  const left = remainingMs(exam, now);
  const item = pack?.items.get(exam.itemIds[exam.index] as string);
  const t = tally(exam);

  const patch = (change: (e: ExamSession) => ExamSession) =>
    updateLearner((s) => ({
      ...s,
      exams: s.exams.map((e) => (e.id === sessionId ? change(e) : e)),
    }));

  const submit = async (by: 'learner' | 'time') => {
    if (submitting.current || !pack) return;
    submitting.current = true;
    setError(undefined);
    try {
      for (const id of exam.itemIds) {
        const response = exam.answers[id];
        if (!response?.trim()) continue;
        const seen = exam.touched[id];
        await record({
          itemId: id,
          response,
          mode: 'exam',
          assisted: false,
          guessed: false,
          presentedAt: seen?.first ?? exam.startedAt,
          answeredAt: Math.min(seen?.last ?? Date.now(), Date.now()),
          // Reserved at the start: a retried submission can never add a second record for the same answer.
          evidenceId: exam.evidenceIds[id] as string,
        });
      }
      patch((e) => ({ ...e, status: 'submitted', submittedAt: Date.now(), endedBy: by }));
      window.location.hash = href.examResult(sessionId);
    } catch (e) {
      submitting.current = false;
      setError(
        e instanceof Error ? e.message : 'Could not save your answers. Nothing is lost; try again.',
      );
    }
  };
  const submitRef = useRef(submit);
  submitRef.current = submit;

  useEffect(() => {
    const tick = () => {
      const n = Date.now();
      setNow(n);
      const remaining = remainingMs(exam, n);
      if (remaining <= 0) void submitRef.current('time');
      for (const [mark_, text] of [
        [300_000, 'Five minutes left.'],
        [60_000, 'One minute left.'],
      ] as const)
        if (remaining <= mark_ && remaining > 0 && !said.current.has(mark_)) {
          said.current.add(mark_);
          setAnnounce(text);
        }
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [exam.id]);

  // A refresh or a closed tab mid-paper asks first. The paper itself is already saved either way.
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, []);

  // The first time a question is shown is part of its evidence timing.
  useEffect(() => {
    const id = exam.itemIds[exam.index];
    if (id && !exam.touched[id])
      patch((e) => ({
        ...e,
        touched: { ...e.touched, [id]: { first: Date.now(), last: Date.now() } },
      }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [exam.index]);

  if (!pack || !item)
    return <NotFound what="This paper" back={href.exam()} backLabel="Back to Exam prep" />;
  const flagged = exam.flags.includes(item.id);
  const goto = (i: number) => {
    patch((e) => ({ ...e, index: Math.max(0, Math.min(e.itemIds.length - 1, i)) }));
    setPalette(false);
  };
  const clock = formatClock(Math.ceil(left / 1000));
  const tone = left < 60_000 ? 'crit' : left < 300_000 ? 'warn' : '';

  // Arrow keys, Home and End move between question buttons, so a paper can be scanned without tabbing through every one.
  const moveInPalette = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    const all = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('button')];
    const at = all.indexOf(document.activeElement as HTMLButtonElement);
    const to = e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1 : step ? at + step : -1;
    if (at < 0 || to < 0 || to >= all.length) return;
    e.preventDefault();
    all[to]?.focus();
  };

  const paletteButtons = (
    <div className="palette" role="group" aria-label="Question palette" onKeyDown={moveInPalette}>
      {exam.itemIds.map((id, i) => {
        const a = hasAnswer(exam, id);
        const f = exam.flags.includes(id);
        return (
          <button
            type="button"
            key={id}
            className={`${i === exam.index ? 'cur' : a ? 'ans' : 'unans'}${f ? ' flg' : ''}`}
            aria-current={i === exam.index ? 'true' : undefined}
            aria-label={`Question ${i + 1}: ${a ? 'answered' : 'not answered'}${f ? ', flagged for review' : ''}`}
            onClick={() => goto(i)}
          >
            {i + 1}
          </button>
        );
      })}
    </div>
  );
  const legend = (
    <>
      <div className="legend" aria-hidden="true">
        <span>
          <i className="box-cur" /> Current
        </span>
        <span>
          <i className="box-ans" /> Answered
        </span>
        <span>
          <i /> Not answered
        </span>
        <span>
          <i className="box-flag" /> Flagged
        </span>
      </div>
      <div className="counts">
        <span>
          <b>{t.answered}</b> answered
        </span>
        <span>
          <b>{t.unanswered}</b> left
        </span>
        <span>
          <b>{t.flagged}</b> flagged
        </span>
      </div>
    </>
  );

  return (
    <>
      <header className="topbar exam-top">
        <a className="btn btn-ghost btn-sm" href={href.dashboard()}>
          <Icon name="back" size="sm" /> Leave
          <span className="sr-only"> (the clock keeps running)</span>
        </a>
        <span className="mid-title">{exam.title}</span>
        <span className="right">
          <span className={`timer ${tone}`} role="timer" aria-live="off" aria-label="Time left">
            <small aria-hidden="true">Left</small> {clock}
          </span>
        </span>
      </header>
      <p className="sr-live" role="status" aria-live="assertive">
        {announce}
      </p>
      <div className="exam-body">
        <div className="exam-main">
          <div className="q-meta">
            <span>
              Question {exam.index + 1} of {exam.itemIds.length}
            </span>
            <button
              type="button"
              className="btn btn-sm"
              aria-pressed={flagged}
              onClick={() =>
                patch((e) => ({
                  ...e,
                  flags: e.flags.includes(item.id)
                    ? e.flags.filter((f) => f !== item.id)
                    : [...e.flags, item.id],
                }))
              }
            >
              <Icon name="flag" size="sm" /> {flagged ? 'Flagged for review' : 'Flag for review'}
            </button>
          </div>
          <section className="card session-card" key={item.id}>
            <ItemView
              item={item}
              value={exam.answers[item.id] ?? ''}
              label={`Question ${exam.index + 1} of ${exam.itemIds.length}`}
              onChange={(v) =>
                patch((e) => ({
                  ...e,
                  answers: { ...e.answers, [item.id]: v },
                  touched: {
                    ...e.touched,
                    [item.id]: { first: e.touched[item.id]?.first ?? Date.now(), last: Date.now() },
                  },
                }))
              }
            />
            {hasAnswer(exam, item.id) && (
              <div>
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  onClick={() =>
                    patch((e) => {
                      const { [item.id]: _gone, ...rest } = e.answers;
                      return { ...e, answers: rest };
                    })
                  }
                >
                  Clear answer
                </button>
              </div>
            )}
          </section>
          {error && (
            <p className="alert err" role="alert">
              <Icon name="alert" />
              <span>{error}</span>
            </p>
          )}
        </div>
        <aside className="palette-col" aria-label="Questions">
          <p className="overline">Questions</p>
          {paletteButtons}
          {legend}
          <button type="button" className="btn btn-primary" onClick={() => setConfirming(true)}>
            Submit exam
          </button>
        </aside>
      </div>
      <div className="exam-foot">
        <button
          type="button"
          className="btn"
          disabled={exam.index === 0}
          onClick={() => goto(exam.index - 1)}
        >
          <Icon name="back" size="sm" /> Previous
        </button>
        <span className="mid">
          <button
            type="button"
            className="btn btn-ghost btn-sm qbtn"
            onClick={() => setPalette(true)}
          >
            <Icon name="grid" size="sm" /> Questions ({t.answered}/{exam.itemIds.length})
          </button>
        </span>
        <span className="end">
          {exam.index === exam.itemIds.length - 1 ? (
            <button type="button" className="btn btn-primary" onClick={() => setConfirming(true)}>
              Submit exam
            </button>
          ) : (
            <button type="button" className="btn btn-primary" onClick={() => goto(exam.index + 1)}>
              Next <Icon name="arrow" size="sm" />
            </button>
          )}
        </span>
      </div>
      {palette && (
        <Modal label="Question palette" className="palette-modal" onClose={() => setPalette(false)}>
          <div className="palette-sheet">
            <div className="row">
              <b>Questions</b>
              <span className="grow" />
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={() => setPalette(false)}
              >
                Close
              </button>
            </div>
            {paletteButtons}
            {legend}
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                setPalette(false);
                setConfirming(true);
              }}
            >
              Submit exam
            </button>
          </div>
        </Modal>
      )}
      {confirming && (
        <ConfirmSubmit
          tally={t}
          busy={submitting.current}
          onCancel={() => setConfirming(false)}
          onConfirm={() => void submit('learner')}
        />
      )}
    </>
  );
}

function ConfirmSubmit({
  tally: t,
  busy,
  onCancel,
  onConfirm,
}: {
  tally: ReturnType<typeof tally>;
  busy: boolean;
  onCancel(): void;
  onConfirm(): void;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  return (
    <Modal
      labelledBy="sub-h"
      className="confirm"
      onClose={onCancel}
      initialFocus={ref}
      closable={!busy}
    >
      <div className="confirm-body">
        <h2 id="sub-h">Submit your exam?</h2>
        <p>
          You have answered <b>{t.answered}</b> question{t.answered === 1 ? '' : 's'}.
          {t.unanswered > 0 && (
            <>
              {' '}
              <b>{t.unanswered}</b> {t.unanswered === 1 ? 'is' : 'are'} not answered.
            </>
          )}
          {t.flagged > 0 && (
            <>
              {' '}
              <b>{t.flagged}</b> {t.flagged === 1 ? 'is' : 'are'} flagged for review.
            </>
          )}{' '}
          You cannot change your answers after you submit.
        </p>
        <div className="rowwrap">
          <button type="button" className="btn btn-primary" onClick={onConfirm} disabled={busy}>
            Submit exam
          </button>
          <button ref={ref} type="button" className="btn" onClick={onCancel}>
            Return to the exam
          </button>
        </div>
      </div>
    </Modal>
  );
}

/** After the sitting: the score, each question with the learner's answer and the worked solution, and sync standing. */
function ExamResults({ sessionId }: { sessionId: string }) {
  const { pack, keys, evidence, learner } = useApp();
  const exam = learner.exams.find((e) => e.id === sessionId && e.status === 'submitted');
  const byId = useMemo(() => new Map(evidence.map((e) => [e.evidenceId, e])), [evidence]);
  if (!pack) return null;
  if (!exam) return <NotFound what="That exam" back={href.exam()} backLabel="Back to Exam prep" />;

  const rows = exam.itemIds.map((id, n) => {
    const item = pack.items.get(id);
    const response = exam.answers[id]?.trim() ? (exam.answers[id] as string) : null;
    const ev = byId.get(exam.evidenceIds[id] as string);
    const key = keys?.get(id);
    const understood =
      response !== null && (ev ? true : key ? mark(key, response).recognised : false);
    const correct = !!ev && shownCorrect(ev);
    return {
      n,
      id,
      item,
      response,
      ev,
      key,
      understood,
      correct,
      flagged: exam.flags.includes(id),
    };
  });
  const score = rows.filter((r) => r.correct).length;
  const waiting = rows.filter((r) => r.ev && standingOf(r.ev) === 'pending').length;
  const unsaved = rows.filter((r) => r.response !== null && !r.ev).length;
  const byObjective = [...new Set(rows.map((r) => r.item?.objectiveId ?? ''))]
    .filter(Boolean)
    .map((o) => ({
      objectiveId: o,
      correct: rows.filter((r) => r.item?.objectiveId === o && r.correct).length,
      total: rows.filter((r) => r.item?.objectiveId === o).length,
    }));
  const weakest = [...byObjective].sort((a, b) => a.correct / a.total - b.correct / b.total)[0];
  const spent = Math.min((exam.submittedAt ?? Date.now()) - exam.startedAt, exam.durationMs);

  return (
    <div className="stack-lg">
      <div className="score-head">
        <div className="score-big" aria-label={`${score} of ${rows.length} correct`}>
          {score}
          <small> / {rows.length}</small>
        </div>
        <div className="stack-sm">
          <h1>{exam.title}</h1>
          <p className="t2">
            {exam.endedBy === 'time' ? 'Time was up, so your answers were submitted for you. ' : ''}
            {formatClock(Math.round(spent / 1000))} of {Math.round(exam.durationMs / 60_000)}{' '}
            minutes used.
          </p>
          {waiting > 0 && (
            <p className="alert info" role="status">
              <Icon name="download" />
              <span>
                {waiting} answer{waiting === 1 ? '' : 's'} waiting to sync. The server re-marks
                every answer; its result is the one that counts.
              </span>
            </p>
          )}
          {waiting === 0 && unsaved === 0 && (
            <p className="muted-note">Every answer has been checked by the server.</p>
          )}
          {unsaved > 0 && (
            <p className="alert warn" role="status">
              <Icon name="alert" />
              <span>
                {unsaved} answer{unsaved === 1 ? ' was' : 's were'} not understood (a number was
                expected) and counted as not correct.
              </span>
            </p>
          )}
        </div>
      </div>

      <section aria-labelledby="eo-h">
        <div className="section-head">
          <h2 id="eo-h">By objective</h2>
        </div>
        <div className="list">
          {byObjective.map((o) => (
            <div className="res-row" key={o.objectiveId}>
              <span className="code">{o.objectiveId}</span>
              <Html
                as="span"
                html={pack.unit.objectives.find((x) => x.id === o.objectiveId)?.titleHtml ?? ''}
              />
              <span className="num">
                {o.correct} of {o.total}
              </span>
              <a className="btn btn-sm btn-ghost" href={href.practise(o.objectiveId)}>
                Practise<span className="sr-only"> {o.objectiveId}</span>
              </a>
            </div>
          ))}
        </div>
      </section>

      <section aria-labelledby="rev-h">
        <div className="section-head">
          <h2 id="rev-h">Question review</h2>
        </div>
        <div className="qdots" role="list" aria-label="Questions at a glance">
          {rows.map((r) => (
            <span
              role="listitem"
              key={r.id}
              className={r.correct ? 'y' : r.response !== null ? 'n' : ''}
              aria-label={`Question ${r.n + 1}: ${r.correct ? 'correct' : r.response !== null ? 'not correct' : 'not answered'}`}
            >
              {r.n + 1}
            </span>
          ))}
        </div>
        <div className="stack" style={{ marginTop: 'var(--s-5)' }}>
          {rows.map((r) => (
            <article className="card review-card" key={r.id} aria-label={`Question ${r.n + 1}`}>
              <p>
                <b>Q{r.n + 1}.</b>{' '}
                <span className={`badge ${r.correct ? 'ok' : r.response !== null ? 'err' : ''}`}>
                  {r.correct ? 'Correct' : r.response !== null ? 'Not correct' : 'Not answered'}
                </span>{' '}
                {r.flagged && <span className="badge warn">Flagged</span>}{' '}
                {r.ev && <span className="small t3">{STANDING_LABEL[standingOf(r.ev)]}</span>}
              </p>
              <Html className="stem" html={r.item?.stemHtml ?? ''} />
              {r.response !== null && (
                <p>
                  <span className="kind">Your answer</span>{' '}
                  {r.item?.responseType === 'multiple_choice' ? (
                    <Html
                      as="span"
                      html={r.item.choices?.find((c) => c.id === r.response)?.html ?? ''}
                    />
                  ) : (
                    <span>{r.response}</span>
                  )}
                </p>
              )}
              {r.key && (
                <p>
                  <span className="kind">Correct answer</span>{' '}
                  {r.key.responseType === 'multiple_choice' ? (
                    <Html
                      as="span"
                      html={
                        r.item?.choices?.find(
                          (c) => c.id === (r.key as { correctChoiceId: string }).correctChoiceId,
                        )?.html ?? ''
                      }
                    />
                  ) : (
                    <span>{r.key.accepted.map((a) => a.value).join(' or ')}</span>
                  )}
                </p>
              )}
              {r.ev?.misconceptionId && (
                <p>
                  <span className="kind">Common slip</span>{' '}
                  {pack.unit.misconceptions.find((m) => m.id === r.ev?.misconceptionId)?.label}
                </p>
              )}
              {r.key?.solutionHtml && (
                <details>
                  <summary>Worked solution</summary>
                  <Html html={r.key.solutionHtml} />
                </details>
              )}
            </article>
          ))}
        </div>
      </section>

      <div className="rowwrap">
        {weakest && weakest.correct < weakest.total && (
          <a className="btn btn-primary" href={href.practise(weakest.objectiveId)}>
            Practise {weakest.objectiveId}
          </a>
        )}
        <a className="btn" href={href.exam()}>
          Take another paper
        </a>
        <a className="btn btn-ghost" href={href.dashboard()}>
          Back to Home
        </a>
      </div>
    </div>
  );
}
