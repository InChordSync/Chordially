import { useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useAuth } from '../../auth/AuthProvider';
import { ApiError } from '../../lib/api';
import type {
  BlindItem,
  BlindView,
  Category,
  Finding,
  LocationKind,
  MyReview,
  Severity,
} from '../../lib/api';
import { studioMessage } from '../../lib/messages';
import { useAsync } from '../../lib/useAsync';
import { Dialog } from '../../ui/Dialog';
import { Icon } from '../../ui/Icon';
import { ErrorState, LoadingRows } from '../../ui/States';
import { VersionBadge, when } from '../../ui/VersionBadge';
import { ApprovalPanel } from './ApprovalPanel';
import { REVIEW_BADGE } from './ReviewQueue';

const Html = ({ html }: { html: string }) => (
  // The server renders this from escaped source; KaTeX markup is the only markup in it.
  <span dangerouslySetInnerHTML={{ __html: html }} />
);

interface Where {
  kind: LocationKind;
  id: string;
  label: string;
}

/** Every part of the unit a finding can point at, labelled for people. */
function locationsOf(view: BlindView): Where[] {
  return [
    { kind: 'unit', id: view.unit.id, label: `Whole unit: ${view.unit.title}` },
    ...view.unit.lessons.map((l) => ({
      kind: 'lesson' as const,
      id: l.id,
      label: `Lesson: ${l.title}`,
    })),
    ...view.unit.lessons.flatMap((l) =>
      l.workedExamples.map((w) => ({
        kind: 'example' as const,
        id: w.id,
        label: `Worked example ${w.id} (${l.title})`,
      })),
    ),
    ...view.items.map((i) => ({ kind: 'item' as const, id: i.id, label: `Question ${i.id}` })),
    ...view.unit.misconceptions.map((m) => ({
      kind: 'misconception' as const,
      id: m.id,
      label: `Misconception: ${m.label}`,
    })),
  ];
}

interface Loaded {
  view: BlindView;
  mine: MyReview;
}

export function ReviewWorkspace() {
  const { subjectId = '', versionId = '' } = useParams();
  const { api } = useAuth();
  const data = useAsync<Loaded>(async () => {
    // The server's key-free representation, and the caller's own review. There is no other source of content here.
    const [view, mine] = await Promise.all([
      api.blindView(subjectId, versionId),
      api.myReview(subjectId, versionId),
    ]);
    return { view, mine };
  }, `${subjectId}/${versionId}`);

  if (data.status === 'loading')
    return (
      <>
        <div className="page-head">
          <h1>Loading review</h1>
        </div>
        <LoadingRows rows={4} />
      </>
    );
  if (data.status === 'error') {
    const e = data.error;
    const own = e instanceof ApiError && e.title === 'two_person_rule';
    const denied = e instanceof ApiError && e.status === 403 && !own;
    const missing = e instanceof ApiError && e.status === 404;
    return (
      <ErrorState
        title={
          own
            ? 'You cannot review your own version'
            : denied
              ? 'You cannot review this subject'
              : missing
                ? 'Version not found'
                : 'Could not load this review'
        }
        detail={
          own || denied
            ? studioMessage(e)
            : missing
              ? 'It may have been removed, or it belongs to another subject.'
              : 'The server could not complete the request.'
        }
        onRetry={own || denied || missing ? undefined : data.reload}
      />
    );
  }
  return (
    <Workspace
      key={versionId}
      subjectId={subjectId}
      versionId={versionId}
      view={data.data.view}
      initial={data.data.mine}
    />
  );
}

function Workspace({
  subjectId,
  versionId,
  view,
  initial,
}: {
  subjectId: string;
  versionId: string;
  view: BlindView;
  initial: MyReview;
}) {
  const { api } = useAuth();
  const [mine, setMine] = useState(initial);
  const [tab, setTab] = useState<'lessons' | 'questions'>('questions');
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<{ at?: Where; edit?: Finding } | null>(null);
  const [confirm, setConfirm] = useState(false);

  const where = useMemo(() => locationsOf(view), [view]);
  const label = (f: Finding) =>
    where.find((w) => w.kind === f.locationKind && w.id === f.locationId)?.label ?? f.locationId;
  const started = mine.status !== 'not_started';
  const open = mine.status === 'in_progress' && mine.state === 'in_review';
  const answered = view.items.filter((i) => (answers[i.id] ?? '').trim() !== '').length;
  const exhausted = mine.attempts >= 5;
  const [badgeClass, badgeText] = REVIEW_BADGE[mine.status];

  const run = async (name: string, fn: () => Promise<void>) => {
    setBusy(name);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(studioMessage(e));
    } finally {
      setBusy(null);
    }
  };
  const refresh = async () => setMine(await api.myReview(subjectId, versionId));

  const start = () =>
    run('start', async () => {
      setMine(await api.startReview(subjectId, versionId));
    });
  const solve = () =>
    run('solve', async () => {
      const used = Object.fromEntries(view.items.map((i) => [i.id, (answers[i.id] ?? '').trim()]));
      await api.solve(subjectId, versionId, used, view.contentHash);
      await refresh();
    });
  const submit = () =>
    run('submit', async () => {
      setConfirm(false);
      setMine(await api.submitReview(subjectId, versionId));
    });
  const toggle = (f: Finding) =>
    run(`resolve-${f.id}`, async () => {
      await api.updateFinding(subjectId, versionId, f.id, { resolved: !f.resolved });
      await refresh();
    });

  const flagged = new Set(mine.solve?.mismatchedItemIds ?? []);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Solve it without seeing the answer</h1>
          <p className="t2">
            {view.unit.title} · {view.items.length} questions · by another author
          </p>
        </div>
        <div className="row" style={{ gap: 'var(--s-2)' }}>
          <VersionBadge state={mine.state} />
          <span className={badgeClass}>{badgeText}</span>
          <span className="badge" title="Answer keys are never sent to this screen">
            <Icon name="lock" size="sm" /> Key hidden
          </span>
        </div>
      </div>

      {error ? (
        <div className="alert err" role="alert">
          {error}
        </div>
      ) : null}
      {mine.state !== 'in_review' &&
      (mine.status === 'not_started' || mine.status === 'in_progress') ? (
        <div className="alert info" role="status">
          This version is no longer in review, so it can be read but not reviewed.
        </div>
      ) : null}
      {!started && mine.state === 'in_review' ? (
        <div className="alert info" role="status">
          <Icon name="info" />
          <div>
            <b>Start the review to answer the questions and record findings.</b>
            <p className="small t2">Starting is recorded in the audit log.</p>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => void start()}
              disabled={busy !== null}
            >
              {busy === 'start' ? 'Starting…' : 'Start review'}
            </button>
          </div>
        </div>
      ) : null}
      {mine.status === 'returned' || mine.status === 'complete' ? (
        <div className={`alert ${mine.status === 'complete' ? 'ok' : 'warn'}`} role="status">
          Review submitted {mine.submittedAt ? when(mine.submittedAt) : ''}:{' '}
          <b>
            {mine.status === 'complete'
              ? 'complete, no blocking findings'
              : 'returned with findings'}
          </b>
          . The author sees your shared findings. Approval is a separate step.
        </div>
      ) : null}

      <div className="grid-2" style={{ alignItems: 'start' }}>
        <section className="pane" aria-label="Content under review">
          <div className="pane-head">
            <div className="tabs" role="group" aria-label="Content">
              <button
                type="button"
                aria-selected={tab === 'questions'}
                onClick={() => setTab('questions')}
              >
                Questions
              </button>
              <button
                type="button"
                aria-selected={tab === 'lessons'}
                onClick={() => setTab('lessons')}
              >
                Lessons and examples
              </button>
            </div>
            <span className="small t3">
              {tab === 'questions' ? `${answered} of ${view.items.length} answered` : ''}
            </span>
          </div>
          <div className="pane-body">
            {tab === 'questions' ? (
              <ol className="plain stack" aria-label="Questions">
                {view.items.map((item) => (
                  <li key={item.id} className="card" data-testid="blind-item">
                    <div className="card-head">
                      <h3>Question {item.id}</h3>
                      <div className="row" style={{ gap: 'var(--s-2)' }}>
                        {flagged.has(item.id) ? (
                          <span className="badge err">Differs from the key</span>
                        ) : null}
                        {open ? (
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() =>
                              setDialog({
                                at: { kind: 'item', id: item.id, label: `Question ${item.id}` },
                              })
                            }
                          >
                            Add finding
                          </button>
                        ) : null}
                      </div>
                    </div>
                    <div className="card-body stack">
                      <p className="stem" style={{ fontSize: '1.125rem' }}>
                        <Html html={item.stemHtml} />
                      </p>
                      <Answer
                        item={item}
                        value={answers[item.id] ?? ''}
                        disabled={!open || exhausted}
                        onChange={(v) => setAnswers({ ...answers, [item.id]: v })}
                      />
                    </div>
                  </li>
                ))}
              </ol>
            ) : (
              <div className="stack">
                {view.unit.lessons.map((l) => (
                  <article key={l.id} className="card" aria-label={`Lesson ${l.title}`}>
                    <div className="card-head">
                      <h3>{l.title}</h3>
                      {open ? (
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() =>
                            setDialog({
                              at: { kind: 'lesson', id: l.id, label: `Lesson: ${l.title}` },
                            })
                          }
                        >
                          Add finding
                        </button>
                      ) : null}
                    </div>
                    <div className="card-body stack">
                      {l.sections.map((s) => (
                        <div key={s.title}>
                          <h4 className="small t3">{s.title}</h4>
                          <p>
                            <Html html={s.html} />
                          </p>
                        </div>
                      ))}
                      {l.workedExamples.map((w) => (
                        <div key={w.id} className="alert">
                          <div>
                            <b>Worked example {w.id}</b>
                            <p>
                              <Html html={w.answeredHtml} />
                            </p>
                            {open ? (
                              <button
                                type="button"
                                className="btn btn-sm"
                                onClick={() =>
                                  setDialog({
                                    at: {
                                      kind: 'example',
                                      id: w.id,
                                      label: `Worked example ${w.id} (${l.title})`,
                                    },
                                  })
                                }
                              >
                                Add finding
                              </button>
                            ) : null}
                          </div>
                        </div>
                      ))}
                    </div>
                  </article>
                ))}
              </div>
            )}
          </div>
        </section>

        <section className="stack" aria-label="Your review">
          <div className="alert info">
            <Icon name="lock" />
            <div>
              <b>The key unlocks nowhere on this screen.</b>
              <p className="small t2">
                Your answers are marked by the server. This keeps your solve independent, and it is
                recorded in the audit log.
              </p>
            </div>
          </div>

          <div className="card">
            <div className="card-head">
              <h3>Your independent solve</h3>
              <span className="small t3">{mine.attempts} of 5 attempts used</span>
            </div>
            <div className="card-body stack">
              {mine.solve ? (
                <p role="status">
                  Your latest solve agreed with <b>{mine.solve.matched}</b> of{' '}
                  <b>{mine.solve.total}</b> keys
                  {mine.solve.clean ? ' and covers every question.' : '.'}
                  {mine.solve.mismatchedItemIds.length ? (
                    <>
                      {' '}
                      It differed on {mine.solve.mismatchedItemIds.join(', ')}: look again, or
                      record a finding.
                    </>
                  ) : null}
                </p>
              ) : (
                <p className="small t2">
                  Answer every question, then submit. The server tells you only which answers
                  differed from its key, never the key itself.
                </p>
              )}
              {open ? (
                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ width: 'fit-content' }}
                  disabled={busy !== null || answered < view.items.length || exhausted}
                  onClick={() => void solve()}
                >
                  {busy === 'solve'
                    ? 'Submitting…'
                    : mine.solve
                      ? 'Submit my solve again'
                      : 'Submit my solve'}
                </button>
              ) : null}
              {open && answered < view.items.length ? (
                <p className="small t3">
                  {view.items.length - answered} questions still need an answer.
                </p>
              ) : null}
            </div>
          </div>

          <div className="card">
            <div className="card-head">
              <h3>Findings and notes</h3>
              {open ? (
                <button type="button" className="btn btn-sm" onClick={() => setDialog({})}>
                  <Icon name="plus" size="sm" /> Add
                </button>
              ) : null}
            </div>
            {mine.findings.length === 0 ? (
              <p className="small t3" style={{ padding: 'var(--s-5)' }}>
                {started
                  ? 'Nothing recorded yet. Findings are tied to a lesson, example or question.'
                  : 'Start the review to record findings.'}
              </p>
            ) : (
              <ul className="plain" aria-label="Your findings">
                {mine.findings.map((f) => (
                  <li key={f.id} className="ver-row">
                    <div>
                      <b>{label(f)}</b>
                      <div className="meta">
                        <span>{f.category}</span>
                        <span>{f.severity}</span>
                        <span>
                          {f.visibility === 'internal' ? 'Private note' : 'Shared with author'}
                        </span>
                        {f.resolved ? <span>Resolved</span> : null}
                        {f.blocksApproval ? (
                          <span className="badge err">Blocks approval</span>
                        ) : null}
                      </div>
                      <p className="small">{f.text}</p>
                    </div>
                    {open ? (
                      <label className="small row" style={{ gap: 'var(--s-2)' }}>
                        <input
                          type="checkbox"
                          checked={f.resolved}
                          disabled={busy !== null}
                          onChange={() => void toggle(f)}
                        />
                        Resolved
                      </label>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="card">
            <div className="card-head">
              <h3>Gates for this version</h3>
            </div>
            <Gate done={started} title="Review started" />
            <Gate done={!!mine.solve} title="Independent blind solve" />
            <Gate
              done={mine.status === 'returned' || mine.status === 'complete'}
              title="Review submitted"
            />
            <Gate
              done={['approved', 'published', 'withdrawn'].includes(mine.state)}
              title="Approval"
            />
          </div>

          <ApprovalPanel
            subjectId={subjectId}
            versionId={versionId}
            refreshKey={`${mine.status}/${mine.state}/${mine.findings.length}`}
            onApproved={() => void refresh()}
          />

          {open ? (
            <div className="stack">
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy !== null || !mine.solve}
                onClick={() => setConfirm(true)}
              >
                Submit review
              </button>
              {!mine.solve ? (
                <p className="small t3">Submit your independent solve before the review.</p>
              ) : null}
            </div>
          ) : null}
          <div className="alert">
            <Icon name="info" />
            <p className="small t2">
              There is no AI approval path. Submitting a review does not approve or publish the
              version. Unresolved blocking and major findings you share hold approval.
            </p>
          </div>
        </section>
      </div>

      {dialog ? (
        <FindingDialog
          where={where}
          at={dialog.at}
          subjectId={subjectId}
          versionId={versionId}
          onClose={() => setDialog(null)}
          onSaved={async () => {
            setDialog(null);
            await refresh();
          }}
        />
      ) : null}
      {confirm ? (
        <Dialog title="Submit review" onClose={() => setConfirm(false)} busy={busy === 'submit'}>
          <p className="t2">
            You will not be able to change your solve or findings afterwards. The author sees the
            outcome and your shared findings; your private notes stay with you.
          </p>
          <div className="actions">
            <button type="button" className="btn" onClick={() => setConfirm(false)}>
              Cancel
            </button>
            <button type="button" className="btn btn-primary" onClick={() => void submit()}>
              Submit review
            </button>
          </div>
        </Dialog>
      ) : null}
    </>
  );
}

function Gate({ done, title }: { done: boolean; title: string }) {
  return (
    <div className="gate">
      <span className={`mark${done ? ' done' : ''}`}>{done ? <Icon name="check" /> : null}</span>
      <b>{title}</b>
      <span />
    </div>
  );
}

function Answer({
  item,
  value,
  disabled,
  onChange,
}: {
  item: BlindItem;
  value: string;
  disabled: boolean;
  onChange: (v: string) => void;
}) {
  if (item.responseType === 'multiple_choice')
    return (
      <div className="options" role="radiogroup" aria-label={`Answer for ${item.id}`}>
        {(item.choices ?? []).map((c) => (
          <button
            key={c.id}
            type="button"
            role="radio"
            aria-checked={value === c.id}
            className={`opt${value === c.id ? ' sel' : ''}`}
            disabled={disabled}
            onClick={() => onChange(c.id)}
          >
            <span className="k">{c.id.toUpperCase()}</span>
            <Html html={c.html} />
            <span />
          </button>
        ))}
      </div>
    );
  return (
    <div className="field">
      <label className="label" htmlFor={`ans-${item.id}`}>
        Your answer for {item.id}
      </label>
      <input
        id={`ans-${item.id}`}
        className="input"
        value={value}
        disabled={disabled}
        inputMode="decimal"
        autoComplete="off"
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}

const CATEGORY: Category[] = ['accuracy', 'clarity', 'notation', 'pedagogy', 'other'];
const SEVERITY: [Severity, string][] = [
  ['blocking', 'Blocking'],
  ['major', 'Major'],
  ['minor', 'Minor'],
  ['suggestion', 'Suggestion'],
];

function FindingDialog({
  where,
  at,
  subjectId,
  versionId,
  onClose,
  onSaved,
}: {
  where: Where[];
  at: Where | undefined;
  subjectId: string;
  versionId: string;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const { api } = useAuth();
  const [loc, setLoc] = useState(at ? `${at.kind}:${at.id}` : `${where[0]!.kind}:${where[0]!.id}`);
  const [category, setCategory] = useState<Category>('accuracy');
  const [severity, setSeverity] = useState<Severity>('major');
  const [visibility, setVisibility] = useState<'author' | 'internal'>('author');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ready = text.trim().length > 0;

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    const [kind, ...rest] = loc.split(':');
    try {
      await api.addFinding(subjectId, versionId, {
        locationKind: kind as LocationKind,
        locationId: rest.join(':'),
        category,
        severity,
        visibility,
        text: text.trim(),
      });
      await onSaved();
    } catch (err) {
      setBusy(false);
      setError(studioMessage(err));
    }
  };
  return (
    <Dialog title="Add a finding" onClose={onClose} busy={busy}>
      <form className="stack" onSubmit={(e) => void save(e)}>
        <div className="field">
          <label className="label" htmlFor="f-loc">
            Where
          </label>
          <select
            id="f-loc"
            className="select"
            value={loc}
            onChange={(e) => setLoc(e.target.value)}
          >
            {where.map((w) => (
              <option key={`${w.kind}:${w.id}`} value={`${w.kind}:${w.id}`}>
                {w.label}
              </option>
            ))}
          </select>
        </div>
        <div className="row" style={{ gap: 'var(--s-3)' }}>
          <div className="field" style={{ flex: 1 }}>
            <label className="label" htmlFor="f-cat">
              Category
            </label>
            <select
              id="f-cat"
              className="select"
              value={category}
              onChange={(e) => setCategory(e.target.value as Category)}
            >
              {CATEGORY.map((c) => (
                <option key={c} value={c}>
                  {c[0]!.toUpperCase() + c.slice(1)}
                </option>
              ))}
            </select>
          </div>
          <div className="field" style={{ flex: 1 }}>
            <label className="label" htmlFor="f-sev">
              Severity
            </label>
            <select
              id="f-sev"
              className="select"
              value={severity}
              onChange={(e) => setSeverity(e.target.value as Severity)}
            >
              {SEVERITY.map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </div>
        </div>
        <fieldset className="field">
          <legend className="label">Who sees it</legend>
          <label className="small row" style={{ gap: 'var(--s-2)' }}>
            <input
              type="radio"
              name="vis"
              checked={visibility === 'author'}
              onChange={() => setVisibility('author')}
            />
            Share with the author once I submit the review
          </label>
          <label className="small row" style={{ gap: 'var(--s-2)' }}>
            <input
              type="radio"
              name="vis"
              checked={visibility === 'internal'}
              onChange={() => setVisibility('internal')}
            />
            Private note, visible only to me
          </label>
        </fieldset>
        <div className="field">
          <label className="label" htmlFor="f-text">
            What did you find?
          </label>
          <textarea
            id="f-text"
            className="textarea"
            rows={4}
            maxLength={2000}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </div>
        {error ? (
          <div className="alert err" role="alert">
            {error}
          </div>
        ) : null}
        <div className="actions">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={!ready || busy}>
            {busy ? 'Saving…' : 'Save finding'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
