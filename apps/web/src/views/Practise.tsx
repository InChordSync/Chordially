import { mark } from '@chordially/assessment-core';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Feedback } from '../components/Feedback';
import { Html } from '../components/Html';
import { ItemView } from '../components/ItemView';
import { StateBadge } from '../components/StateBadge';
import { activePractice, shownCorrect, standingOf, STANDING_LABEL } from '../lib/learner';
import type { LearnerState, PracticeSession } from '../lib/learner';
import { capacity, chooseNext, firstAttempts, questionsFor, SESSION_SIZES } from '../lib/practice';
import { href } from '../lib/route';
import { groupSubjects } from '../lib/subjects';
import { objectiveViews } from '../lib/view';
import type { ObjectiveView } from '../lib/view';
import { useApp } from '../state';
import type { AnswerOutcome } from '../state';
import { KeysNotice } from '../components/KeysNotice';
import { Icon } from '../ui/Icon';
import { NotFound } from './Learn';

export function Practise({ objectiveId, resultId }: { objectiveId?: string; resultId?: string }) {
  const { learner } = useApp();
  if (resultId) return <PractiseResults sessionId={resultId} />;
  const active = activePractice(learner);
  if (active) return <PractiseRun key={active.id} sessionId={active.id} />;
  return <PractiseSetup {...(objectiveId ? { preselect: objectiveId } : {})} />;
}

/** Choose what to practise. Practise stands alone: nothing here depends on Learn or Exam prep. */
function PractiseSetup({ preselect }: { preselect?: string }) {
  const { pack, learner, server, local, evidence, updateLearner, keys } = useApp();
  const { subjects, subjectId, unitId, switching, switchSubject, switchUnit } = useApp();
  const groups = groupSubjects(subjects);
  const unitsHere = groups.find((g) => g.subjectId === subjectId)?.units ?? [];
  const known = pack?.unit.objectives.some((o) => o.id === preselect);
  const [scope, setScope] = useState<string>(known && preselect ? preselect : 'all');
  const [size, setSize] = useState<number>(5);
  if (!pack) return null;
  if (preselect && !known)
    return (
      <NotFound what="That objective" back={href.practise()} backLabel="Choose what to practise" />
    );
  const views = objectiveViews(pack, server, local, evidence);
  const ids = scope === 'all' ? pack.unit.objectives.map((o) => o.id) : [scope];
  const available = capacity(pack, ids);
  const length = Math.min(size, available);

  const start = (objectiveIds: string[], count: number, fixedItemIds?: string[]) => {
    const session: PracticeSession = {
      id: crypto.randomUUID(),
      objectiveIds,
      ...(fixedItemIds ? { fixedItemIds } : {}),
      size: count,
      startedAt: Date.now(),
      answers: [],
      packVersion: pack.manifest.packVersion,
      contentHash: pack.manifest.contentHash,
    };
    const first = chooseNext(pack, session, evidence, views);
    if (!first) return;
    session.currentItemId = first.id;
    session.presentedAt = Date.now();
    updateLearner((s) => ({ ...s, practice: [session, ...s.practice].slice(0, 50) }));
  };
  const finished = learner.practice.filter((s) => s.finishedAt).slice(0, 5);

  return (
    <div className="stack-lg">
      <div className="page-head">
        <div>
          <h1>Practise</h1>
          <p className="t2">
            Answer questions, learn from the feedback, and build your mastery. No lesson needed
            first.
          </p>
        </div>
      </div>
      <KeysNotice then="start practising" />
      <section className="card session-card" aria-labelledby="setup-h">
        <h2 id="setup-h">Start a session</h2>
        <div className="grid-2">
          <div className="field">
            <label className="label" htmlFor="subj">
              Subject
            </label>
            <select
              id="subj"
              className="select"
              value={subjectId}
              disabled={groups.length < 2 || switching}
              aria-describedby="subj-d"
              onChange={(e) => void switchSubject(e.target.value).catch(() => undefined)}
            >
              {groups.map((g) => (
                <option key={g.subjectId} value={g.subjectId} disabled={!g.available}>
                  {g.name}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label className="label" htmlFor="unit">
              Unit
            </label>
            <select
              id="unit"
              className="select"
              value={unitId}
              disabled={unitsHere.length < 2 || switching}
              onChange={(e) => void switchUnit(e.target.value).catch(() => undefined)}
            >
              {unitsHere.map((u) => (
                <option key={u.unitId} value={u.unitId} disabled={!u.available}>
                  {u.unitTitle ?? u.unitId}
                </option>
              ))}
            </select>
          </div>
        </div>
        <p id="subj-d" className="muted-note">
          Each subject has its own practice. More subjects appear when they are published.
        </p>
        <div className="field">
          <label className="label" htmlFor="obj">
            Objective
          </label>
          <select
            id="obj"
            className="select"
            value={scope}
            onChange={(e) => setScope(e.target.value)}
          >
            <option value="all">All objectives (mixed)</option>
            {pack.unit.objectives.map((o) => (
              <option key={o.id} value={o.id}>
                {o.id}: {o.title}
              </option>
            ))}
          </select>
        </div>
        <fieldset className="field" style={{ border: 0, padding: 0 }}>
          <legend className="label">Number of questions</legend>
          <div className="segmented">
            {SESSION_SIZES.map((n) => (
              <button
                type="button"
                key={n}
                aria-pressed={length === Math.min(n, available)}
                onClick={() => setSize(n)}
              >
                {Math.min(n, available)}
              </button>
            ))}
          </div>
          <p className="muted-note">
            {available} question{available === 1 ? '' : 's'} available here. A hint, a guess or a
            second try is saved but does not count towards Mastered.
          </p>
        </fieldset>
        <div>
          <button
            type="button"
            className="btn btn-primary btn-lg"
            disabled={!keys || available === 0}
            onClick={() => start(ids, length)}
          >
            Start session
          </button>
        </div>
      </section>

      <section aria-labelledby="po-h">
        <div className="section-head">
          <h2 id="po-h">Progress by objective</h2>
        </div>
        <div className="list">
          {pack.unit.objectives.map((o) => {
            const v = views.get(o.id) as ObjectiveView;
            return (
              <div className="tbl-row" key={o.id}>
                <span className="code">{o.id}</span>
                <div>
                  <b>
                    <Html as="span" html={o.titleHtml} />
                  </b>
                  <p className="small t3">
                    {v.insufficient ? 'Not enough counted answers yet. ' : ''}
                    {questionsFor(pack, [o.id]).length} questions
                    {v.pendingAnswers > 0 ? ` · ${v.pendingAnswers} waiting to sync` : ''}
                  </p>
                </div>
                <div className="rowwrap">
                  <StateBadge state={v.state} />
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => setScope(o.id)}
                    aria-label={`Choose ${o.id}`}
                  >
                    Choose
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {finished.length > 0 && (
        <section aria-labelledby="rs-h">
          <div className="section-head">
            <h2 id="rs-h">Recent sessions</h2>
          </div>
          <div className="list">
            {finished.map((s) => (
              <SessionRow key={s.id} session={s} />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

function sessionScore(s: PracticeSession, shown: (id: string) => boolean | undefined) {
  const first = firstAttempts(s);
  return {
    correct: first.filter((a) => shown(a.evidenceId) ?? a.correct).length,
    total: first.length,
  };
}

export function SessionRow({ session }: { session: PracticeSession }) {
  const { evidence } = useApp();
  const byId = useMemo(() => new Map(evidence.map((e) => [e.evidenceId, e])), [evidence]);
  const score = sessionScore(session, (id) => {
    const e = byId.get(id);
    return e ? shownCorrect(e) : undefined;
  });
  return (
    <a className="row-item" href={href.practiseResult(session.id)}>
      <span className="lead-ico">
        <Icon name="practise" />
      </span>
      <div>
        <b>
          {session.objectiveIds.length === 1 ? session.objectiveIds[0] : 'Mixed practice'}:{' '}
          {score.correct} of {score.total} correct
        </b>
        <div className="small t3">
          {new Date(session.finishedAt ?? session.startedAt).toLocaleString()}
          {session.fixedItemIds ? ' · Mistakes again' : ''}
        </div>
      </div>
      <Icon name="chev" size="sm" />
    </a>
  );
}

/** A session under way. The question on screen is saved, so a refresh or an interruption shows the same one. */
function PractiseRun({ sessionId }: { sessionId: string }) {
  const { pack, keys, evidence, server, local, record, learner, updateLearner } = useApp();
  const session = learner.practice.find((s) => s.id === sessionId) as PracticeSession;
  const views = useMemo(
    () => (pack ? objectiveViews(pack, server, local, evidence) : new Map<string, ObjectiveView>()),
    [pack, server, local, evidence],
  );
  const item = session.currentItemId ? pack?.items.get(session.currentItemId) : undefined;
  const key = item ? keys?.get(item.id) : undefined;
  const done = firstAttempts(session);
  const lastAnswer = [...session.answers].reverse().find((a) => a.itemId === item?.id);
  const earlier = lastAnswer
    ? evidence.find((e) => e.evidenceId === lastAnswer.evidenceId)
    : undefined;

  const [value, setValue] = useState('');
  const [fresh, setFresh] = useState<AnswerOutcome>();
  const [guessed, setGuessed] = useState(false);
  const [hint, setHint] = useState(false);
  const [retry, setRetry] = useState(false);
  const [error, setError] = useState<string>();
  const shownAt = useRef(session.presentedAt ?? Date.now());
  useEffect(() => {
    shownAt.current = session.presentedAt ?? Date.now();
  }, [session.currentItemId, session.presentedAt]);
  useEffect(() => {
    setValue('');
    setFresh(undefined);
    setGuessed(false);
    setHint(false);
    setRetry(false);
    setError(undefined);
  }, [session.currentItemId]);

  if (!pack || !item)
    return (
      <div className="focus-main">
        <NotFound
          what="This session's question"
          back={href.practise()}
          backLabel="Back to Practise"
        />
      </div>
    );

  const objective = pack.unit.objectives.find((o) => o.id === item.objectiveId);
  const outcome: (AnswerOutcome & { response: string }) | undefined =
    fresh && fresh.recognised
      ? { ...fresh, response: value }
      : earlier && key && !retry
        ? { ...mark(key, earlier.response), key, response: earlier.response }
        : undefined;
  const answered = !!outcome?.recognised;
  const attempt = lastAnswer?.attempt ?? 0;
  const canRetry = answered && !outcome.correct && attempt === 1 && !session.fixedItemIds;
  const response = outcome?.response ?? value;
  const number = Math.min(done.length + (answered ? 0 : 1), session.size);
  const hintSection =
    pack.unit.lessons
      .find((l) => l.objectiveId === item.objectiveId)
      ?.sections.find((s) => /^(steps|big idea)$/i.test(s.title.trim())) ?? undefined;

  const submit = async () => {
    try {
      const out = await record({
        itemId: item.id,
        response: value,
        mode: 'practise',
        // A hint, or a second try after seeing the feedback, is saved but cannot count towards Mastered.
        assisted: hint || retry,
        guessed,
        presentedAt: shownAt.current,
      });
      setFresh(out);
      setError(undefined);
      if (out.recognised && out.evidenceId) {
        const evidenceId = out.evidenceId;
        updateLearner((s) => ({
          ...s,
          practice: s.practice.map((p) =>
            p.id === sessionId
              ? {
                  ...p,
                  answers: [
                    ...p.answers,
                    {
                      itemId: item.id,
                      objectiveId: item.objectiveId,
                      evidenceId,
                      attempt: retry ? 2 : 1,
                      correct: out.correct,
                      at: Date.now(),
                    },
                  ],
                }
              : p,
          ),
        }));
        setRetry(false);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save your answer');
    }
  };

  const advance = () => {
    const current = learner.practice.find((s) => s.id === sessionId) as PracticeSession;
    const next = chooseNext(pack, current, evidence, views);
    updateLearner((s) => ({
      ...s,
      practice: s.practice.map((p) =>
        p.id !== sessionId
          ? p
          : next
            ? { ...p, currentItemId: next.id, presentedAt: Date.now() }
            : { ...p, finishedAt: Date.now() },
      ),
    }));
    if (!next) window.location.hash = href.practiseResult(sessionId);
  };
  const endNow = () => {
    // Leaving with nothing answered discards the session; otherwise it ends here and shows its results.
    if (session.answers.length === 0) {
      updateLearner((s) => ({ ...s, practice: s.practice.filter((p) => p.id !== sessionId) }));
      window.location.hash = href.practise();
      return;
    }
    updateLearner((s) => ({
      ...s,
      practice: s.practice.map((p) => (p.id === sessionId ? { ...p, finishedAt: Date.now() } : p)),
    }));
    window.location.hash = href.practiseResult(sessionId);
  };
  const isLast = answered && done.length >= session.size;

  return (
    <>
      <header className="topbar">
        <button
          type="button"
          className="btn btn-ghost btn-sm btn-icon"
          aria-label="End session"
          onClick={endNow}
        >
          <Icon name="x" />
        </button>
        <nav className="crumbs" aria-label="Breadcrumb">
          <b>
            {session.fixedItemIds
              ? 'Mistakes again'
              : session.objectiveIds.length === 1
                ? `Practise ${session.objectiveIds[0]}`
                : 'Mixed practice'}
          </b>
        </nav>
        <span className="grow" />
        <span className="small t3 num">
          Question {number} of {session.size}
        </span>
        <span className="segs" role="img" aria-label={`${done.length} of ${session.size} answered`}>
          {Array.from({ length: session.size }, (_, i) => (
            <span key={i} className={i < done.length ? 'done' : i === done.length ? 'now' : ''} />
          ))}
        </span>
      </header>
      <div className="focus-main">
        <form
          className="focus-col"
          onSubmit={(e) => {
            e.preventDefault();
            if (!answered && value.trim()) void submit();
          }}
        >
          <div className="q-meta">
            <span>
              {objective ? `${objective.id} · ` : ''}
              <Html as="span" html={objective?.titleHtml ?? ''} />
            </span>
            <StateBadge state={views.get(item.objectiveId)?.state ?? 'not_started'} />
          </div>
          <ItemView
            key={item.id}
            item={item}
            value={answered ? response : value}
            onChange={setValue}
            disabled={answered}
            label={`Question ${number} of ${session.size}`}
            feedback={
              answered && outcome?.key.responseType === 'multiple_choice'
                ? { chosenId: response, correctId: outcome.key.correctChoiceId }
                : undefined
            }
          />
          {!answered && (
            <div className="stack">
              <label className="check">
                <input
                  type="checkbox"
                  checked={guessed}
                  onChange={(e) => setGuessed(e.target.checked)}
                />
                <span>I am guessing</span>
              </label>
              <p className="muted-note">
                Guesses, hints and second tries are saved but do not count towards Mastered.
              </p>
              <div className="rowwrap">
                <button
                  type="submit"
                  className="btn btn-primary btn-lg"
                  disabled={!value.trim() || !key}
                >
                  Check answer
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={() => setHint(true)}
                  disabled={hint || !hintSection}
                >
                  <Icon name="bulb" size="sm" /> {hint ? 'Hint shown' : 'Show a hint'}
                </button>
              </div>
              {hint && hintSection && (
                <div className="note" role="note">
                  <span className="kind">Hint · from the lesson: {hintSection.title}</span>
                  <Html html={hintSection.html} />
                  <p className="muted-note">This attempt will not count towards Mastered.</p>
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
                        pack.unit.misconceptions.find((m) => m.id === outcome.misconceptionId)
                          ?.label ?? '',
                    }
                  : {})}
              >
                {attempt >= 2 && (
                  <p className="muted-note">
                    This was a second try, so it does not count towards Mastered.
                  </p>
                )}
              </Feedback>
              <div className="rowwrap">
                {canRetry && (
                  <button
                    type="button"
                    className="btn"
                    onClick={() => {
                      setFresh(undefined);
                      setValue('');
                      setRetry(true);
                      shownAt.current = Date.now();
                    }}
                  >
                    <Icon name="undo" size="sm" /> Try again
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-primary btn-lg"
                  onClick={advance}
                  autoFocus
                >
                  {isLast ? 'See results' : 'Next question'}
                </button>
              </div>
            </>
          )}
        </form>
      </div>
    </>
  );
}

/** The end of a session: the score on first tries, what to review, and where each answer stands with the server. */
function PractiseResults({ sessionId }: { sessionId: string }) {
  const { pack, keys, evidence, server, local, updateLearner, learner } = useApp();
  const session = learner.practice.find((s) => s.id === sessionId);
  const byId = useMemo(() => new Map(evidence.map((e) => [e.evidenceId, e])), [evidence]);
  if (!pack) return null;
  if (!session)
    return <NotFound what="That session" back={href.practise()} backLabel="Back to Practise" />;
  const views = objectiveViews(pack, server, local, evidence);
  const first = firstAttempts(session);
  const verdict = (id: string, fallback: boolean) => {
    const e = byId.get(id);
    return e ? shownCorrect(e) : fallback;
  };
  const correct = first.filter((a) => verdict(a.evidenceId, a.correct)).length;
  const wrong = first.filter((a) => !verdict(a.evidenceId, a.correct));
  const objectives = [...new Set(first.map((a) => a.objectiveId))];
  const pending = session.answers.filter(
    (a) => standingOf(byId.get(a.evidenceId)) === 'pending',
  ).length;

  const again = () => {
    const ids = wrong.map((a) => a.itemId);
    const objectiveIds = [...new Set(wrong.map((a) => a.objectiveId))];
    const next: PracticeSession = {
      id: crypto.randomUUID(),
      objectiveIds,
      fixedItemIds: ids,
      size: ids.length,
      startedAt: Date.now(),
      currentItemId: ids[0] as string,
      presentedAt: Date.now(),
      answers: [],
      packVersion: pack.manifest.packVersion,
      contentHash: pack.manifest.contentHash,
    };
    updateLearner((s: LearnerState) => ({ ...s, practice: [next, ...s.practice].slice(0, 50) }));
    window.location.hash = href.practise();
  };

  return (
    <div className="stack-lg">
      <div className="score-head">
        <div className="score-big" aria-label={`${correct} of ${first.length} correct`}>
          {correct}
          <small> / {first.length}</small>
        </div>
        <div className="stack-sm">
          <h1>{wrong.length === 0 ? 'A clean session' : 'Session complete'}</h1>
          <p className="t2">
            First tries only: hints, guesses and second tries are saved but are not part of this
            score.
          </p>
          {pending > 0 ? (
            <p className="alert info" role="status">
              <Icon name="download" />
              <span>
                {pending} answer{pending === 1 ? '' : 's'} waiting to sync. The server re-marks
                every answer; its result is the one that counts.
              </span>
            </p>
          ) : (
            <p className="muted-note">Every answer has been checked by the server.</p>
          )}
        </div>
      </div>

      <section aria-labelledby="by-h">
        <div className="section-head">
          <h2 id="by-h">Progress by objective</h2>
        </div>
        <div className="list">
          {objectives.map((id) => {
            const o = pack.unit.objectives.find((x) => x.id === id);
            const v = views.get(id);
            const here = first.filter((a) => a.objectiveId === id);
            return (
              <div className="res-row" key={id}>
                <span className="code">{id}</span>
                <Html as="span" html={o?.titleHtml ?? ''} />
                <span className="num">
                  {here.filter((a) => verdict(a.evidenceId, a.correct)).length} of {here.length}
                </span>
                {v && <StateBadge state={v.state} />}
              </div>
            );
          })}
        </div>
      </section>

      {wrong.length > 0 && (
        <section aria-labelledby="mis-h">
          <div className="section-head">
            <h2 id="mis-h">Review your mistakes</h2>
          </div>
          <div className="stack">
            {wrong.map((a) => {
              const item = pack.items.get(a.itemId);
              const k = keys?.get(a.itemId);
              const ev = byId.get(a.evidenceId);
              const m = ev && k ? mark(k, ev.response) : undefined;
              const retried = session.answers.find((x) => x.itemId === a.itemId && x.attempt === 2);
              return (
                <article className="card review-card" key={a.evidenceId}>
                  <Html className="stem" html={item?.stemHtml ?? ''} />
                  <p className="small t3">
                    {ev ? STANDING_LABEL[standingOf(ev)] : STANDING_LABEL.pending}
                    {retried ? ` · second try ${retried.correct ? 'correct' : 'not correct'}` : ''}
                  </p>
                  {m?.misconceptionId && (
                    <p>
                      <span className="kind">Common slip</span>{' '}
                      {pack.unit.misconceptions.find((x) => x.id === m.misconceptionId)?.label}
                    </p>
                  )}
                  {k?.solutionHtml && (
                    <details>
                      <summary>Worked solution</summary>
                      <Html html={k.solutionHtml} />
                    </details>
                  )}
                </article>
              );
            })}
          </div>
        </section>
      )}

      <div className="rowwrap">
        {wrong.length > 0 && (
          <button type="button" className="btn btn-primary" onClick={again}>
            Practise these again
          </button>
        )}
        <a className={`btn ${wrong.length > 0 ? '' : 'btn-primary'}`} href={href.practise()}>
          Start another session
        </a>
        <a className="btn btn-ghost" href={href.dashboard()}>
          Back to Home
        </a>
      </div>
    </div>
  );
}
