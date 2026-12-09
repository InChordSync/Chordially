import { useEffect, useMemo, useRef, useState } from 'react';
import { Html } from '../components/Html';
import { ItemView } from '../components/ItemView';
import { formatClock, scoreExam } from '../lib/exam';
import type { ExamResult } from '../lib/exam';
import { useApp } from '../state';

export function ExamPrep(_: { resultId?: string }) {
  const { pack, keys, record } = useApp();
  const set = pack?.unit.examSets[0];
  const [started, setStarted] = useState<number>();
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [index, setIndex] = useState(0);
  const [left, setLeft] = useState(0);
  const [result, setResult] = useState<ExamResult>();
  const [error, setError] = useState<string>();
  const submitted = useRef(false);
  // First time each question was shown and the last time its answer changed, for the evidence timing fields.
  const touched = useRef<Record<string, { first: number; last: number }>>({});

  const items = useMemo(
    () => (set && pack ? set.itemIds.map((id) => pack.items.get(id)!).filter(Boolean) : []),
    [set, pack],
  );

  const finish = async () => {
    if (submitted.current || !keys) return;
    submitted.current = true;
    const scored = scoreExam(items, keys, answers);
    try {
      for (const r of scored.items) {
        if (r.answered && r.response !== null)
          await record({
            itemId: r.itemId,
            response: r.response,
            mode: 'exam',
            assisted: false,
            guessed: false,
            presentedAt: touched.current[r.itemId]?.first ?? started ?? Date.now(),
            answeredAt: touched.current[r.itemId]?.last ?? Date.now(),
          });
      }
      setResult(scored);
    } catch (e) {
      submitted.current = false;
      setError(e instanceof Error ? e.message : 'Could not save your answers');
    }
  };
  const finishRef = useRef(finish);
  finishRef.current = finish;

  useEffect(() => {
    if (started === undefined || result) return;
    const tick = () => {
      const remaining = Math.round(
        ((set?.durationMinutes ?? 0) * 60_000 - (Date.now() - started)) / 1000,
      );
      setLeft(remaining);
      if (remaining <= 0) void finishRef.current();
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [started, result, set?.durationMinutes]);

  if (!pack || !set)
    return (
      <p>
        No exam set available. <a href="#/">Back</a>
      </p>
    );

  if (result) {
    return (
      <article>
        <h2>Results</h2>
        <section className="card">
          <p>
            <strong>
              {result.correct} of {result.total}
            </strong>{' '}
            correct.
          </p>
          <ul className="plain">
            {result.byObjective.map((o) => (
              <li key={o.objectiveId}>
                {o.objectiveId}: {o.correct} of {o.total}
              </li>
            ))}
          </ul>
        </section>
        <section aria-labelledby="rev-h">
          <h3 id="rev-h">Question review</h3>
          {result.items.map((r, n) => {
            const key = keys?.get(r.itemId);
            return (
              <div className="card" key={r.itemId}>
                <p>
                  <strong>Q{n + 1}.</strong>{' '}
                  {r.correct ? 'Correct' : r.answered ? 'Not correct' : 'Not answered'}
                </p>
                <Html html={pack.items.get(r.itemId)?.stemHtml ?? ''} />
                {key?.solutionHtml && (
                  <details>
                    <summary>Worked solution</summary>
                    <Html html={key.solutionHtml} />
                  </details>
                )}
                {r.misconceptionId && (
                  <p className="muted">
                    Common slip:{' '}
                    {pack.unit.misconceptions.find((m) => m.id === r.misconceptionId)?.label}
                  </p>
                )}
              </div>
            );
          })}
        </section>
        <p>
          <a className="btn primary" href="#/">
            Back to objectives
          </a>
        </p>
      </article>
    );
  }

  if (started === undefined) {
    return (
      <article className="card">
        <h2>{set.title}</h2>
        <p>
          {items.length} questions, {set.durationMinutes} minutes. Answers are marked when you
          finish, as in a real paper.
        </p>
        {!keys && (
          <p role="alert">Answer keys are not on this device yet. Connect once to download them.</p>
        )}
        <button className="btn primary" disabled={!keys} onClick={() => setStarted(Date.now())}>
          Start
        </button>
      </article>
    );
  }

  const item = items[index]!;
  touched.current[item.id] ??= { first: Date.now(), last: Date.now() };
  return (
    <article>
      <div className="row">
        <h2>
          Question {index + 1} of {items.length}
        </h2>
        <span className="timer" role="timer" aria-label="Time left">
          {formatClock(left)}
        </span>
      </div>
      <section className="card" key={item.id}>
        <ItemView
          item={item}
          value={answers[item.id] ?? ''}
          onChange={(v) => {
            const now = Date.now();
            touched.current[item.id] = { first: touched.current[item.id]?.first ?? now, last: now };
            setAnswers((a) => ({ ...a, [item.id]: v }));
          }}
        />
      </section>
      {error && <p role="alert">{error}</p>}
      <div className="actions">
        <button className="btn" disabled={index === 0} onClick={() => setIndex((i) => i - 1)}>
          Previous
        </button>
        <button
          className="btn"
          disabled={index === items.length - 1}
          onClick={() => setIndex((i) => i + 1)}
        >
          Next
        </button>
        <button className="btn primary" onClick={() => void finish()}>
          Finish and mark
        </button>
      </div>
      <p className="muted">
        {Object.values(answers).filter((a) => a.trim()).length} of {items.length} answered.
      </p>
    </article>
  );
}
