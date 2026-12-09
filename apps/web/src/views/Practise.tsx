import { useEffect, useMemo, useRef, useState } from 'react';
import { Feedback } from '../components/Feedback';
import { Html } from '../components/Html';
import { ItemView } from '../components/ItemView';
import { StateBadge } from '../components/StateBadge';
import { selectNextItem } from '../lib/practice';
import { useApp } from '../state';
import type { AnswerOutcome } from '../state';

export function Practise({ objectiveId: given }: { objectiveId?: string; resultId?: string }) {
  const objectiveId = given ?? '';
  const { pack, evidence, local, server, record } = useApp();
  const [value, setValue] = useState('');
  const [outcome, setOutcome] = useState<AnswerOutcome>();
  const [assisted, setAssisted] = useState(false);
  const [guessed, setGuessed] = useState(false);
  const [error, setError] = useState<string>();
  const [round, setRound] = useState(0);
  const shownAt = useRef(Date.now());

  const objective = pack?.unit.objectives.find((o) => o.id === objectiveId);
  const history = useMemo(
    () =>
      evidence
        .filter(
          (e) => e.mode === 'practise' && pack?.items.get(e.itemId)?.objectiveId === objectiveId,
        )
        .map((e) => ({
          itemId: e.itemId,
          correct: e.correct,
          at: new Date(e.answeredAt).getTime(),
        })),
    // `round` makes the next question stable until the learner asks for another.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pack, objectiveId, round],
  );
  const persistent = local.get(objectiveId)?.persistentMisconceptions ?? [];
  const item = useMemo(
    () =>
      pack && objective
        ? selectNextItem(
            objective.itemIds.map((id) => pack.items.get(id)!).filter(Boolean),
            history,
            persistent,
          )
        : undefined,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pack, objective, history],
  );
  const currentItemId = item?.id;
  useEffect(() => {
    shownAt.current = Date.now();
  }, [currentItemId]);
  if (!pack || !objective || !item)
    return (
      <p>
        Nothing to practise here. <a href="#/">Back</a>
      </p>
    );

  const state =
    server?.objectives.find((o) => o.objectiveId === objectiveId)?.state ??
    local.get(objectiveId)?.state ??
    'not_started';
  const submit = async () => {
    try {
      setOutcome(
        await record({
          itemId: item.id,
          response: value,
          mode: 'practise',
          assisted,
          guessed,
          presentedAt: shownAt.current,
        }),
      );
      setError(undefined);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save your answer');
    }
  };
  const next = () => {
    setOutcome(undefined);
    setValue('');
    setAssisted(false);
    setGuessed(false);
    setRound((r) => r + 1);
  };
  const answered = !!outcome?.recognised;
  const key = outcome?.key;
  return (
    <article>
      <p>
        <a href="#/">&larr; All objectives</a>
      </p>
      <div className="row">
        <h2>Practise: {objective.id}</h2>
        <StateBadge state={state} />
      </div>
      <Html className="muted" html={objective.titleHtml} />
      <section className="card" key={item.id}>
        <ItemView
          item={item}
          value={value}
          onChange={setValue}
          disabled={answered}
          feedback={
            answered && key?.responseType === 'multiple_choice'
              ? { chosenId: value, correctId: key.correctChoiceId }
              : undefined
          }
        />
        {!answered && (
          <>
            <p>
              <label>
                <input
                  type="checkbox"
                  checked={guessed}
                  onChange={(e) => setGuessed(e.target.checked)}
                />{' '}
                I am guessing
              </label>
            </p>
            <p className="muted">
              Guesses and answers after looking at the solution are saved but do not count towards
              Mastered.
            </p>
            <div className="actions">
              <button
                className="btn primary"
                disabled={!value.trim()}
                onClick={() => void submit()}
              >
                Check answer
              </button>
              <button className="btn" onClick={() => setAssisted(true)} disabled={assisted}>
                {assisted ? 'Hint used' : 'I need a hint'}
              </button>
            </div>
            {assisted && (
              <p className="banner info" role="status">
                Hint mode: work through the lesson first, then answer. This attempt will not count
                towards Mastered.
              </p>
            )}
          </>
        )}
        {outcome && !outcome.recognised && (
          <p role="alert">That does not look like a number. Try something like 3, -2.5 or 3/4.</p>
        )}
        {error && <p role="alert">{error}</p>}
        {answered && key && (
          <>
            <Feedback
              correct={outcome.correct}
              chosenId={value}
              answerKey={key}
              {...(outcome.misconceptionId
                ? {
                    misconceptionLabel:
                      pack.unit.misconceptions.find((m) => m.id === outcome.misconceptionId)
                        ?.label ?? '',
                  }
                : {})}
            />
            <div className="actions">
              <button className="btn primary" onClick={next}>
                Next question
              </button>
            </div>
          </>
        )}
      </section>
      <p className="muted">{local.get(objectiveId)?.reason}</p>
    </article>
  );
}
