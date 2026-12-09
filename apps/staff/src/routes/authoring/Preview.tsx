import type { EntityRef, UnitSource } from '../../lib/unit';
import { MathText } from '../../ui/Math';

/** What the selected part looks like to a learner. The key is shown because the viewer is the author. */
export function Preview({ source, target }: { source: UnitSource; target: EntityRef }) {
  if (target.kind === 'item') {
    const item = source.items.find((i) => i.id === target.id);
    if (!item) return null;
    return (
      <div className="phone" data-testid="preview-item">
        <span className="badge accent" style={{ width: 'fit-content' }}>
          {item.objectiveId}
        </span>
        <p className="stem">
          <MathText text={item.stem || 'The stem is empty.'} />
        </p>
        {item.responseType === 'multiple_choice' ? (
          <div className="options">
            {item.choices.map((c) => (
              <div key={c.id} className="opt" style={{ cursor: 'default' }}>
                <span className="k">{c.id.toUpperCase()}</span>
                <MathText text={c.text || 'Empty option'} />
                {c.correct ? (
                  <span className="tag" style={{ color: 'var(--ok)' }}>
                    Key
                  </span>
                ) : (
                  <span />
                )}
              </div>
            ))}
          </div>
        ) : (
          <div className="opt" style={{ cursor: 'default' }}>
            <span className="k">=</span>
            <span className="mono">
              {item.accepted.map((a) => `${a.value} ± ${a.tolerance}`).join(' or ')}
            </span>
            <span className="tag" style={{ color: 'var(--ok)' }}>
              Key
            </span>
          </div>
        )}
        {item.solution ? (
          <div className="preview-note">
            <span className="overline">Solution</span>
            <MathText text={item.solution} />
          </div>
        ) : null}
      </div>
    );
  }
  if (target.kind === 'lesson') {
    const lesson = source.lessons.find((l) => l.id === target.id);
    if (!lesson) return null;
    return (
      <div className="phone" data-testid="preview-lesson">
        <h3>{lesson.title}</h3>
        {lesson.sections.map((s, n) => (
          <div key={n} className="stack-sm">
            <b>{s.title}</b>
            <p>
              <MathText text={s.body} />
            </p>
          </div>
        ))}
        {lesson.watchOutFor.length ? (
          <div className="preview-note">
            <span className="overline">Watch out for</span>
            <ul className="plain">
              {lesson.watchOutFor.map((w, n) => (
                <li key={n}>
                  <MathText text={w} />
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
    );
  }
  if (target.kind === 'example') {
    const ex = source.workedExamples.find((w) => w.id === target.id);
    if (!ex) return null;
    return (
      <div className="phone" data-testid="preview-example">
        <p className="stem">
          <MathText text={ex.prompt} />
        </p>
        <div className="preview-note">
          <span className="overline">{ex.faded ? 'Faded steps' : 'Worked answer'}</span>
          <MathText text={ex.answered} />
        </div>
      </div>
    );
  }
  if (target.kind === 'misconception') {
    const m = source.misconceptions.find((x) => x.id === target.id);
    return (
      <div className="phone">
        <span className="overline">Misconception {target.id}</span>
        <p>{m?.label}</p>
      </div>
    );
  }
  return (
    <div className="phone">
      <h3>{source.unit.title}</h3>
      <p className="small t3">
        {source.items.length} questions · {source.lessons.length} lessons ·{' '}
        {source.workedExamples.length} worked examples
      </p>
    </div>
  );
}
