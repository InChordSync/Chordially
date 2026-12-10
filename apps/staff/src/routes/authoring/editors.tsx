import { useEffect, useState } from 'react';
import type { SourceItem } from '../../lib/unit';
import {
  entityDocument,
  parseJson,
  replaceEntity,
  withExample,
  withItem,
  withLesson,
  withMisconception,
  withUnit,
} from '../../lib/unit';
import type { EntityRef, Lesson, UnitSource } from '../../lib/unit';
import { Icon } from '../../ui/Icon';
import { MathField } from '../../ui/Math';
import { NumberField, SelectField, TextField } from './fields';

export interface EditorProps {
  source: UnitSource;
  onChange: (next: UnitSource) => void;
  disabled: boolean;
}
const LETTERS = 'abcdefghijklmnopqrstuvwxyz';
const nextId = (taken: string[]) =>
  LETTERS.split('').find((l) => !taken.includes(l)) ?? `o${taken.length + 1}`;

const objectiveOptions = (s: UnitSource) =>
  s.unit.objectives.map((o) => ({ value: o.id, label: `${o.id} · ${o.title}` }));
const misconceptionOptions = (s: UnitSource, none = 'No misconception') => [
  { value: '', label: none },
  ...s.misconceptions.map((m) => ({ value: m.id, label: `${m.id} · ${m.label}` })),
];

/* ----- Question ---------------------------------------------------------------------------------------------------- */

export function ItemEditor({
  id,
  tab,
  ...p
}: EditorProps & { id: string; tab: 'question' | 'explanation' | 'details' }) {
  const { source, onChange, disabled } = p;
  const item = source.items.find((i) => i.id === id);
  if (!item) return null;
  const set = (fn: (i: SourceItem) => SourceItem) => onChange(withItem(source, id, fn));
  const patch = (partial: Partial<SourceItem>) => set((i) => ({ ...i, ...partial }) as SourceItem);

  if (tab === 'details')
    return (
      <>
        <SelectField
          label="Objective"
          value={item.objectiveId}
          options={objectiveOptions(source)}
          disabled={disabled}
          onChange={(v) => patch({ objectiveId: v })}
        />
        <div className="grid-3">
          <SelectField
            label="Difficulty"
            value={item.difficulty}
            disabled={disabled}
            options={['easy', 'intermediate', 'challenging'].map((v) => ({ value: v, label: v }))}
            onChange={(v) => patch({ difficulty: v as SourceItem['difficulty'] })}
          />
          <SelectField
            label="Kind"
            value={item.kind}
            disabled={disabled}
            options={['procedural', 'conceptual', 'application'].map((v) => ({
              value: v,
              label: v,
            }))}
            onChange={(v) => patch({ kind: v as SourceItem['kind'] })}
          />
          <SelectField
            label="Bank"
            value={item.bank}
            disabled={disabled}
            options={[
              { value: 'main', label: 'Main bank' },
              { value: 'mock', label: 'Mock exam' },
            ]}
            onChange={(v) => patch({ bank: v as SourceItem['bank'] })}
          />
        </div>
        <TextField
          label="Prerequisite objectives"
          mono
          value={item.prerequisites.join(', ')}
          disabled={disabled}
          hint="Comma-separated objective ids."
          onChange={(v) =>
            patch({
              prerequisites: v
                .split(',')
                .map((x) => x.trim())
                .filter(Boolean),
            })
          }
        />
        <p className="small t3">
          Review status is set by the review workflow, not here. This question is{' '}
          <b>{item.status.replace('_', ' ')}</b> in the source.
        </p>
      </>
    );

  if (tab === 'explanation')
    return (
      <>
        <MathField
          label="Worked solution"
          rows={4}
          value={item.solution ?? ''}
          disabled={disabled}
          hint="Shown to the learner after they answer."
          onChange={(v) => patch({ solution: v === '' ? null : v })}
        />
        {item.followUp ? (
          <>
            <MathField
              label="Follow-up question"
              rows={2}
              value={item.followUp.stem}
              disabled={disabled}
              onChange={(v) =>
                patch({ followUp: { stem: v, answer: item.followUp?.answer ?? '' } })
              }
            />
            <MathField
              label="Follow-up answer"
              rows={2}
              value={item.followUp.answer}
              disabled={disabled}
              onChange={(v) => patch({ followUp: { stem: item.followUp?.stem ?? '', answer: v } })}
            />
            {!disabled ? (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => patch({ followUp: null })}
              >
                Remove follow-up
              </button>
            ) : null}
          </>
        ) : !disabled ? (
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            style={{ width: 'fit-content' }}
            onClick={() => patch({ followUp: { stem: '', answer: '' } })}
          >
            <Icon name="plus" size="sm" /> Add follow-up
          </button>
        ) : (
          <p className="small t3">No follow-up question.</p>
        )}
      </>
    );

  return (
    <>
      <MathField
        label="Question stem"
        value={item.stem}
        disabled={disabled}
        hint="Maths between $ signs renders live in the preview."
        onChange={(v) => patch({ stem: v })}
      />
      <div className="field">
        <span className="label">Answer type</span>
        <div
          className="segmented"
          style={{ width: 'fit-content' }}
          title="The answer type is fixed once a question exists."
        >
          <button type="button" aria-pressed={item.responseType === 'multiple_choice'} disabled>
            Multiple choice
          </button>
          <button type="button" aria-pressed={item.responseType === 'numeric'} disabled>
            Numeric
          </button>
        </div>
      </div>
      {item.responseType === 'multiple_choice' ? (
        <ChoiceEditor item={item} {...p} set={set} />
      ) : (
        <NumericEditor item={item} {...p} set={set} />
      )}
    </>
  );
}

type Mc = Extract<SourceItem, { responseType: 'multiple_choice' }>;
type Num = Extract<SourceItem, { responseType: 'numeric' }>;

function ChoiceEditor({
  item,
  source,
  disabled,
  set,
}: EditorProps & { item: Mc; set: (fn: (i: SourceItem) => SourceItem) => void }) {
  const edit = (fn: (c: Mc['choices']) => Mc['choices']) =>
    set((i) => ({ ...(i as Mc), choices: fn((i as Mc).choices) }));
  const setChoice = (cid: string, partial: Partial<Mc['choices'][number]>) =>
    edit((cs) => cs.map((c) => (c.id === cid ? { ...c, ...partial } : c)));
  return (
    <div className="field">
      <span className="label">Options</span>
      <div className="stack-sm">
        {item.choices.map((c, n) => (
          <div key={c.id} className={`opt-row${c.correct ? ' correct' : ''}`}>
            <span className="k" aria-hidden="true">
              {c.id.toUpperCase()}
            </span>
            <div className="stack-sm">
              <MathField
                label={`Option ${c.id.toUpperCase()}`}
                single
                value={c.text}
                disabled={disabled}
                onChange={(v) => setChoice(c.id, { text: v })}
              />
              <input
                className="input"
                aria-label={`Feedback for option ${c.id.toUpperCase()}`}
                placeholder={
                  c.correct ? 'Why this is correct (optional)' : 'Feedback for this option'
                }
                value={c.why ?? ''}
                disabled={disabled}
                onChange={(e) =>
                  setChoice(c.id, { why: e.target.value === '' ? null : e.target.value })
                }
              />
              {!c.correct ? (
                <SelectField
                  compact
                  label={`Misconception for option ${c.id.toUpperCase()}`}
                  value={c.misconceptionId ?? ''}
                  disabled={disabled}
                  options={misconceptionOptions(source)}
                  onChange={(v) => setChoice(c.id, { misconceptionId: v === '' ? null : v })}
                />
              ) : null}
            </div>
            <div className="stack-sm" style={{ justifyItems: 'end' }}>
              <label className="check">
                <input
                  type="radio"
                  name={`key-${item.id}`}
                  checked={c.correct}
                  disabled={disabled}
                  onChange={() =>
                    edit((cs) =>
                      cs.map((x) => ({
                        ...x,
                        correct: x.id === c.id,
                        misconceptionId: x.id === c.id ? null : x.misconceptionId,
                      })),
                    )
                  }
                />
                <span>Key</span>
              </label>
              {!disabled && item.choices.length > 2 ? (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm btn-icon"
                  aria-label={`Remove option ${c.id.toUpperCase()}`}
                  onClick={() => edit((cs) => cs.filter((x) => x.id !== c.id))}
                >
                  <Icon name="x" size="sm" />
                </button>
              ) : null}
            </div>
            {!c.correct && !c.why && n >= 0 ? (
              <div className="warn-line" style={{ gridColumn: '2 / -1' }}>
                <Icon name="alert" size="sm" />
                Wrong options teach best with a line of feedback.
              </div>
            ) : null}
          </div>
        ))}
        {!disabled ? (
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            style={{ width: 'fit-content' }}
            onClick={() =>
              edit((cs) => [
                ...cs,
                {
                  id: nextId(cs.map((c) => c.id)),
                  text: '',
                  correct: false,
                  why: null,
                  misconceptionId: null,
                },
              ])
            }
          >
            <Icon name="plus" size="sm" /> Add option
          </button>
        ) : null}
      </div>
    </div>
  );
}

function NumericEditor({
  item,
  source,
  disabled,
  set,
}: EditorProps & { item: Num; set: (fn: (i: SourceItem) => SourceItem) => void }) {
  const edit = (partial: Partial<Num>) => set((i) => ({ ...(i as Num), ...partial }));
  return (
    <>
      <div className="field">
        <span className="label">Accepted answers</span>
        <div className="stack-sm">
          {item.accepted.map((a, n) => (
            <div key={n} className="row">
              <NumberField
                label={`Accepted value ${n + 1}`}
                value={a.value}
                disabled={disabled}
                onChange={(value) =>
                  edit({ accepted: item.accepted.map((x, j) => (j === n ? { ...x, value } : x)) })
                }
              />
              <span className="small t3">±</span>
              <NumberField
                label={`Tolerance ${n + 1}`}
                value={a.tolerance}
                disabled={disabled}
                onChange={(tolerance) =>
                  edit({
                    accepted: item.accepted.map((x, j) => (j === n ? { ...x, tolerance } : x)),
                  })
                }
              />
              {!disabled && item.accepted.length > 1 ? (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm btn-icon"
                  aria-label={`Remove accepted answer ${n + 1}`}
                  onClick={() => edit({ accepted: item.accepted.filter((_, j) => j !== n) })}
                >
                  <Icon name="x" size="sm" />
                </button>
              ) : null}
            </div>
          ))}
          {!disabled ? (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              style={{ width: 'fit-content' }}
              onClick={() => edit({ accepted: [...item.accepted, { value: 0, tolerance: 0 }] })}
            >
              <Icon name="plus" size="sm" /> Add accepted answer
            </button>
          ) : null}
        </div>
      </div>
      <div className="field">
        <span className="label">Common wrong answers</span>
        <div className="stack-sm">
          {item.commonWrong.length === 0 ? <p className="small t3">None recorded.</p> : null}
          {item.commonWrong.map((w, n) => (
            <div key={n} className="row">
              <NumberField
                label={`Wrong value ${n + 1}`}
                value={w.value}
                disabled={disabled}
                onChange={(value) =>
                  edit({
                    commonWrong: item.commonWrong.map((x, j) => (j === n ? { ...x, value } : x)),
                  })
                }
              />
              <SelectField
                compact
                label={`Misconception for wrong value ${n + 1}`}
                value={w.misconceptionId}
                disabled={disabled}
                options={misconceptionOptions(source, 'Choose a misconception')}
                onChange={(misconceptionId) =>
                  edit({
                    commonWrong: item.commonWrong.map((x, j) =>
                      j === n ? { ...x, misconceptionId } : x,
                    ),
                  })
                }
              />
              {!disabled ? (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm btn-icon"
                  aria-label={`Remove wrong value ${n + 1}`}
                  onClick={() => edit({ commonWrong: item.commonWrong.filter((_, j) => j !== n) })}
                >
                  <Icon name="x" size="sm" />
                </button>
              ) : null}
            </div>
          ))}
        </div>
      </div>
    </>
  );
}

/* ----- Lesson, example, misconception, unit ------------------------------------------------------------------------- */

export function LessonEditor({ id, ...p }: EditorProps & { id: string }) {
  const { source, onChange, disabled } = p;
  const lesson = source.lessons.find((l) => l.id === id);
  if (!lesson) return null;
  const set = (fn: (l: Lesson) => Lesson) => onChange(withLesson(source, id, fn));
  return (
    <>
      <TextField
        label="Lesson title"
        value={lesson.title}
        disabled={disabled}
        onChange={(title) => set((l) => ({ ...l, title }))}
      />
      <SelectField
        label="Objective"
        value={lesson.objectiveId}
        options={objectiveOptions(source)}
        disabled={disabled}
        onChange={(objectiveId) => set((l) => ({ ...l, objectiveId }))}
      />
      {lesson.sections.map((s, n) => (
        <div key={n} className="stack-sm lesson-section">
          <div className="row between">
            <span className="overline">Section {n + 1}</span>
            {!disabled && lesson.sections.length > 1 ? (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                aria-label={`Remove section ${n + 1}`}
                onClick={() =>
                  set((l) => ({ ...l, sections: l.sections.filter((_, j) => j !== n) }))
                }
              >
                Remove
              </button>
            ) : null}
          </div>
          <TextField
            label={`Section ${n + 1} title`}
            value={s.title}
            disabled={disabled}
            onChange={(title) =>
              set((l) => ({
                ...l,
                sections: l.sections.map((x, j) => (j === n ? { ...x, title } : x)),
              }))
            }
          />
          <MathField
            label={`Section ${n + 1} text`}
            rows={5}
            value={s.body}
            disabled={disabled}
            onChange={(body) =>
              set((l) => ({
                ...l,
                sections: l.sections.map((x, j) => (j === n ? { ...x, body } : x)),
              }))
            }
          />
        </div>
      ))}
      {!disabled ? (
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          style={{ width: 'fit-content' }}
          onClick={() => set((l) => ({ ...l, sections: [...l.sections, { title: '', body: '' }] }))}
        >
          <Icon name="plus" size="sm" /> Add section
        </button>
      ) : null}
      <div className="field">
        <span className="label">Watch out for</span>
        <div className="stack-sm">
          {lesson.watchOutFor.map((w, n) => (
            <div key={n} className="row">
              <input
                className="input"
                aria-label={`Watch out for ${n + 1}`}
                value={w}
                disabled={disabled}
                onChange={(e) =>
                  set((l) => ({
                    ...l,
                    watchOutFor: l.watchOutFor.map((x, j) => (j === n ? e.target.value : x)),
                  }))
                }
              />
              {!disabled ? (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm btn-icon"
                  aria-label={`Remove watch out for ${n + 1}`}
                  onClick={() =>
                    set((l) => ({ ...l, watchOutFor: l.watchOutFor.filter((_, j) => j !== n) }))
                  }
                >
                  <Icon name="x" size="sm" />
                </button>
              ) : null}
            </div>
          ))}
          {!disabled ? (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              style={{ width: 'fit-content' }}
              onClick={() => set((l) => ({ ...l, watchOutFor: [...l.watchOutFor, ''] }))}
            >
              <Icon name="plus" size="sm" /> Add a pitfall
            </button>
          ) : null}
        </div>
      </div>
      <p className="small t3">
        Linked: {lesson.workedExampleIds.length} worked examples, {lesson.checkItemIds.length} check
        questions. Edit links in the JSON tab.
      </p>
    </>
  );
}

export function ExampleEditor({ id, ...p }: EditorProps & { id: string }) {
  const { source, onChange, disabled } = p;
  const ex = source.workedExamples.find((w) => w.id === id);
  if (!ex) return null;
  const set = (partial: Partial<typeof ex>) =>
    onChange(withExample(source, id, (w) => ({ ...w, ...partial })));
  return (
    <>
      <SelectField
        label="Objective"
        value={ex.objectiveId}
        options={objectiveOptions(source)}
        disabled={disabled}
        onChange={(objectiveId) => set({ objectiveId })}
      />
      <label className="check">
        <input
          type="checkbox"
          checked={ex.faded}
          disabled={disabled}
          onChange={(e) => set({ faded: e.target.checked })}
        />
        <span>Faded example (the learner completes the last steps)</span>
      </label>
      <MathField
        label="Prompt"
        rows={3}
        value={ex.prompt}
        disabled={disabled}
        onChange={(prompt) => set({ prompt })}
      />
      <MathField
        label="Worked answer"
        rows={6}
        value={ex.answered}
        disabled={disabled}
        onChange={(answered) => set({ answered })}
      />
    </>
  );
}

export function MisconceptionEditor({ id, ...p }: EditorProps & { id: string }) {
  const { source, onChange, disabled } = p;
  const m = source.misconceptions.find((x) => x.id === id);
  if (!m) return null;
  const uses = source.items.filter((i) =>
    i.responseType === 'multiple_choice'
      ? i.choices.some((c) => c.misconceptionId === id)
      : i.commonWrong.some((w) => w.misconceptionId === id),
  ).length;
  return (
    <>
      <TextField
        label="What the learner believes"
        value={m.label}
        disabled={disabled}
        onChange={(label) => onChange(withMisconception(source, id, (x) => ({ ...x, label })))}
      />
      <p className="small t3">
        Id <span className="mono">{m.id}</span> · used by {uses}{' '}
        {uses === 1 ? 'question' : 'questions'}.
      </p>
    </>
  );
}

export function UnitEditor({ source, onChange, disabled }: EditorProps) {
  const u = source.unit;
  return (
    <>
      <TextField
        label="Unit title"
        value={u.title}
        disabled={disabled}
        onChange={(title) => onChange(withUnit(source, { title }))}
      />
      <TextField
        label="Version label"
        mono
        value={u.packVersion}
        disabled={disabled}
        hint="Shown in the version list. Change it when you want to tell versions apart."
        onChange={(packVersion) => onChange(withUnit(source, { packVersion }))}
      />
      <TextField
        label="Status note"
        value={u.statusNote}
        disabled={disabled}
        onChange={(statusNote) => onChange(withUnit(source, { statusNote }))}
      />
      <div className="field">
        <span className="label">Objectives</span>
        <ul className="plain small">
          {u.objectives.map((o) => (
            <li key={o.id}>
              <span className="mono">{o.id}</span> · {o.title}
            </li>
          ))}
        </ul>
        <span className="hint">Objectives and exam sets are edited in the JSON tab.</span>
      </div>
    </>
  );
}

/* ----- JSON fallback ------------------------------------------------------------------------------------------------ */

export function JsonEditor({ target, ...p }: EditorProps & { target: EntityRef }) {
  const { source, onChange, disabled } = p;
  const current = JSON.stringify(entityDocument(source, target), null, 2);
  const [text, setText] = useState(current);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setText(current);
    setError(null);
  }, [current, target.kind, target.id]);

  const apply = () => {
    const parsed = parseJson(text);
    if (!parsed.ok) return setError(`This is not valid JSON: ${parsed.message}`);
    try {
      onChange(replaceEntity(source, target, parsed.value));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That change could not be applied.');
    }
  };
  return (
    <div className="field">
      <label className="label" htmlFor="json-doc">
        Source JSON
      </label>
      <textarea
        id="json-doc"
        className="textarea mono"
        rows={18}
        spellCheck={false}
        value={text}
        disabled={disabled}
        aria-invalid={error ? true : undefined}
        aria-describedby="json-msg"
        onChange={(e) => setText(e.target.value)}
      />
      <span
        id="json-msg"
        className={error ? 'error-text' : 'hint'}
        role={error ? 'alert' : undefined}
      >
        {error ??
          'The same document the server stores. The server checks the structure when you save.'}
      </span>
      {!disabled ? (
        <button
          type="button"
          className="btn btn-sm"
          style={{ width: 'fit-content' }}
          onClick={apply}
          disabled={text === current}
        >
          Apply JSON
        </button>
      ) : null}
    </div>
  );
}
