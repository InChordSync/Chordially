import { useRef, useState } from 'react';
import { Feedback } from '../components/Feedback';
import { Html } from '../components/Html';
import { ItemView } from '../components/ItemView';
import { useApp } from '../state';
import type { AnswerOutcome } from '../state';

export function Learn({ objectiveId }: { objectiveId: string }) {
  const { pack } = useApp();
  const lesson = pack?.unit.lessons.find((l) => l.objectiveId === objectiveId);
  if (!pack || !lesson)
    return (
      <p>
        Lesson not found. <a href="#/">Back</a>
      </p>
    );
  return (
    <article>
      <p>
        <a href="#/">&larr; All objectives</a>
      </p>
      <h2>{lesson.title}</h2>
      {lesson.sections.map((s) => (
        <section className="card" key={s.title}>
          <h3>{s.title}</h3>
          <Html html={s.html} />
        </section>
      ))}
      <section aria-labelledby="we-h">
        <h3 id="we-h">Worked examples</h3>
        {lesson.workedExamples.map((w) => (
          <WorkedExample
            key={w.id}
            id={w.id}
            faded={w.faded}
            promptHtml={w.promptHtml}
            answeredHtml={w.answeredHtml}
          />
        ))}
      </section>
      {lesson.watchOutFor.length > 0 && (
        <section className="card">
          <h3>Watch out for</h3>
          <ul>
            {lesson.watchOutFor.map((m) => (
              <li key={m.id}>{m.label}</li>
            ))}
          </ul>
        </section>
      )}
      <section aria-labelledby="chk-h">
        <h3 id="chk-h">Check your understanding</h3>
        <p className="muted">
          These checks help you learn. They do not count towards Mastered; use Practise for that.
        </p>
        {lesson.checkItemIds.map((id) => (
          <LearnCheck key={id} itemId={id} />
        ))}
        <p>
          <a className="btn primary" href={`#/practise/${objectiveId}`}>
            Go to Practise
          </a>
        </p>
      </section>
    </article>
  );
}

function WorkedExample({
  id,
  faded,
  promptHtml,
  answeredHtml,
}: {
  id: string;
  faded: boolean;
  promptHtml: string;
  answeredHtml: string;
}) {
  const [open, setOpen] = useState(!faded);
  return (
    <div className="we">
      <p className="muted">
        {id} {faded ? '(you try, then check)' : '(full)'}
      </p>
      <Html html={open ? answeredHtml : promptHtml} />
      {faded && (
        <button className="btn" onClick={() => setOpen((o) => !o)}>
          {open ? 'Hide answers' : 'Show answers'}
        </button>
      )}
    </div>
  );
}

function LearnCheck({ itemId }: { itemId: string }) {
  const { pack, record } = useApp();
  const item = pack?.items.get(itemId);
  const [value, setValue] = useState('');
  const [outcome, setOutcome] = useState<AnswerOutcome>();
  const [error, setError] = useState<string>();
  const shownAt = useRef(Date.now());
  if (!item || !pack) return null;
  const submit = async () => {
    try {
      setOutcome(
        await record({
          itemId,
          response: value,
          mode: 'learn',
          assisted: false,
          guessed: false,
          presentedAt: shownAt.current,
        }),
      );
      setError(undefined);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save your answer');
    }
  };
  return (
    <div className="card">
      <ItemView
        item={item}
        value={value}
        onChange={setValue}
        disabled={!!outcome?.recognised}
        feedback={
          outcome?.recognised && outcome.key.responseType === 'multiple_choice'
            ? { chosenId: value, correctId: outcome.key.correctChoiceId }
            : undefined
        }
      />
      {!outcome?.recognised && (
        <button className="btn primary" disabled={!value.trim()} onClick={() => void submit()}>
          Check
        </button>
      )}
      {outcome && !outcome.recognised && (
        <p role="alert">That does not look like a number. Try something like 3, -2.5 or 3/4.</p>
      )}
      {error && <p role="alert">{error}</p>}
      {outcome?.recognised && (
        <Feedback
          correct={outcome.correct}
          chosenId={value}
          answerKey={outcome.key}
          {...(outcome.misconceptionId
            ? {
                misconceptionLabel:
                  pack.unit.misconceptions.find((m) => m.id === outcome.misconceptionId)?.label ??
                  '',
              }
            : {})}
        />
      )}
    </div>
  );
}
