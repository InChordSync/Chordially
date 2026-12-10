import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { useBlocker, useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '../../auth/AuthProvider';
import { ApiError } from '../../lib/api';
import type { VersionDetail } from '../../lib/api';
import { describeError, studioMessage } from '../../lib/messages';
import { can } from '../../lib/permissions';
import {
  entityTitle,
  exists,
  KIND_LABEL,
  locatePath,
  looksLikeUnit,
  mathIssues,
  sameDocument,
  UNIT_REF,
} from '../../lib/unit';
import type { EntityRef, UnitSource } from '../../lib/unit';
import { useAsync } from '../../lib/useAsync';
import { TopbarActions } from '../../shell/TopbarSlot';
import { Dialog } from '../../ui/Dialog';
import { Icon } from '../../ui/Icon';
import { ErrorState, LoadingRows } from '../../ui/States';
import { STATE_LABEL, VersionBadge, when } from '../../ui/VersionBadge';
import { Checks } from './Checks';
import {
  ExampleEditor,
  ItemEditor,
  JsonEditor,
  LessonEditor,
  MisconceptionEditor,
  UnitEditor,
} from './editors';
import { allEntities, Outline } from './Outline';
import { FeedbackPanel } from './Feedback';
import { Preview } from './Preview';
import { RevokeApproval } from '../review/RevokeApproval';

interface Loaded {
  detail: VersionDetail;
  source: UnitSource;
}

export function VersionWorkspace() {
  const { subjectId = '', versionId = '' } = useParams();
  const { api } = useAuth();
  const data = useAsync<Loaded>(async () => {
    const [detail, src] = await Promise.all([
      api.versionDetail(subjectId, versionId),
      api.versionSource(subjectId, versionId),
    ]);
    if (!looksLikeUnit(src.source)) throw new Error('The stored document is not a unit.');
    return { detail, source: src.source };
  }, `${subjectId}/${versionId}`);

  if (data.status === 'loading')
    return (
      <>
        <div className="page-head">
          <h1>Loading version</h1>
        </div>
        <LoadingRows rows={4} />
      </>
    );
  if (data.status === 'error') {
    const missing = data.error instanceof ApiError && data.error.status === 404;
    const withheld =
      data.error instanceof ApiError && data.error.title === 'source_withheld_in_review';
    return (
      <ErrorState
        title={
          missing
            ? 'Version not found'
            : withheld
              ? 'Source withheld during review'
              : 'Could not load this version'
        }
        detail={
          missing
            ? 'It may have been removed, or it belongs to another subject.'
            : withheld
              ? studioMessage(data.error)
              : describeError(data.error)
        }
        onRetry={data.reload}
      />
    );
  }
  return (
    <Workspace
      key={versionId}
      subjectId={subjectId}
      detail={data.data.detail}
      saved={data.data.source}
      reload={data.reload}
    />
  );
}

type Tab = 'question' | 'explanation' | 'details' | 'json';

const FLOW = ['Draft', 'Checks', 'Blind solve', 'Second approval', 'Release'] as const;
/** Where a version stands on the approved workflow strip. */
function flowIndex(state: VersionDetail['version']['state'], ok: boolean): number {
  if (state === 'draft') return ok ? 1 : 0;
  if (state === 'in_review') return 2;
  if (state === 'approved') return 3;
  if (state === 'published') return 5;
  return 0;
}

function Workspace({
  subjectId,
  detail,
  saved,
  reload,
}: {
  subjectId: string;
  detail: VersionDetail;
  saved: UnitSource;
  reload: () => void;
}) {
  const { state } = useAuth();
  const navigate = useNavigate();
  const { version } = detail;
  const me = state.status === 'authenticated' ? state.me.id : '';
  const isAuthor = version.authorId === me;
  // Only decides whether to offer the action: the server checks the permission and the author again.
  const canReview = can(
    state.status === 'authenticated' ? state.me.assignments : [],
    'content.review',
    subjectId,
  );

  const [source, setSource] = useState<UnitSource>(saved);
  const [forked, setForked] = useState(false);
  const [sel, setSel] = useState<EntityRef>(UNIT_REF);
  const [tab, setTab] = useState<Tab>('question');
  const [view, setView] = useState<'edit' | 'preview'>('edit');
  const [dialog, setDialog] = useState<'save' | 'submit' | null>(null);
  const leaving = useRef(false);

  const editable = version.state === 'draft' || forked;
  const dirty = !sameDocument(source, saved);
  const problems = version.validation.problems;
  const localIssues = useMemo(() => mathIssues(source), [source]);
  const target = exists(source, sel) ? sel : UNIT_REF;

  const blocker = useBlocker(() => dirty && !leaving.current);
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const go = (r: EntityRef) => {
    setSel(r);
    setTab('question');
    setView('edit');
  };
  const submitBlock = !isAuthor
    ? "Only this version's author can submit it."
    : version.state !== 'draft'
      ? 'Only a draft can be submitted.'
      : dirty
        ? 'Save your changes first. The server checks the saved version.'
        : !version.validation.ok
          ? 'Fix the validation problems and save a new draft first.'
          : null;

  const step = flowIndex(version.state, version.validation.ok);
  const warnings = problems.length + localIssues.length;

  return (
    <>
      <TopbarActions>
        {version.state !== 'draft' && !forked ? (
          <button type="button" className="btn btn-sm" onClick={() => setForked(true)}>
            Edit as new draft
          </button>
        ) : (
          <>
            <button
              type="button"
              className="btn btn-sm"
              disabled={!dirty || !editable}
              onClick={() => setDialog('save')}
            >
              Save draft
            </button>
            <button
              type="button"
              className="btn btn-sm btn-primary keep"
              disabled={submitBlock !== null}
              title={submitBlock ?? undefined}
              onClick={() => setDialog('submit')}
            >
              Submit for review
            </button>
          </>
        )}
      </TopbarActions>

      <div className="statusbar">
        <div className="flow" aria-label="Workflow">
          {FLOW.map((label, n) => (
            <Fragment key={label}>
              {n > 0 ? <span className="ar">›</span> : null}
              <span className={`st${n < step ? ' done' : n === step ? ' cur' : ''}`}>
                <i />
                {label}
              </span>
            </Fragment>
          ))}
        </div>
        <span className="grow" />
        <span className="small t3">
          <VersionBadge state={version.state} /> {version.label} · saved {when(version.createdAt)}
          {dirty ? ' · unsaved changes' : ''}
        </span>
        <a className="small" href="#checks">
          <span
            className={`status-dot ${problems.length ? 'e' : warnings ? 'w' : 'ok'}`}
            style={{ display: 'inline-block', marginRight: 6 }}
          />
          {warnings === 0
            ? 'No problems'
            : `${warnings} ${warnings === 1 ? 'problem' : 'problems'}`}
        </a>
      </div>

      {!editable ? (
        <div className="alert info" role="status">
          This version is <b>{STATE_LABEL[version.state].toLowerCase()}</b> and cannot be changed.
          Use “Edit as new draft” to start a new version from it; this one stays as it is.
        </div>
      ) : null}
      {version.state === 'approved' && !isAuthor && canReview ? (
        <div className="alert warn" role="status">
          <div>
            <b>Approved, not yet published.</b>
            <p className="small t2">
              Publication re-checks the review. If this approval should not stand (for example, it
              was given before reviews were required), revoke it with a reason. The content stays as
              it is; the author continues with a new draft.
            </p>
            <RevokeApproval subjectId={subjectId} versionId={version.id} onChanged={reload} />
          </div>
        </div>
      ) : null}
      {isAuthor && version.state !== 'draft' ? (
        <FeedbackPanel
          subjectId={subjectId}
          versionId={version.id}
          titleOf={(kind, id) => `${KIND_LABEL[kind as keyof typeof KIND_LABEL] ?? kind} ${id}`}
        />
      ) : null}
      {!isAuthor && version.state === 'draft' ? (
        <div className="alert info" role="status">
          Drafted by another author. You can edit it and save your own draft; only its author can
          submit this one.
        </div>
      ) : null}

      <div
        className="tabs ws-tabs"
        role="group"
        aria-label="Workspace view"
        style={{ marginBottom: 'var(--s-3)' }}
      >
        <button type="button" aria-selected={view === 'edit'} onClick={() => setView('edit')}>
          Edit
        </button>
        <button type="button" aria-selected={view === 'preview'} onClick={() => setView('preview')}>
          Preview
        </button>
      </div>

      <div className="workspace" data-view={view}>
        <Outline source={source} selected={target} onSelect={go} />

        <section className="pane" data-pane="edit" aria-label="Editor">
          <div className="pane-head">
            <span>
              {KIND_LABEL[target.kind]}
              {target.id ? ` · ${entityTitle(source, target)}` : ''}
            </span>
            <label className="outline-fallback">
              <span className="sr-only">Jump to</span>
              <select
                className="select"
                aria-label="Jump to"
                value={`${target.kind}:${target.id}`}
                onChange={(e) => {
                  const [kind, ...rest] = e.target.value.split(':');
                  go({ kind: kind as EntityRef['kind'], id: rest.join(':') });
                }}
              >
                {Array.from(new Set(allEntities(source).map((x) => x.group))).map((g) => (
                  <optgroup key={g} label={g}>
                    {allEntities(source)
                      .filter((x) => x.group === g)
                      .map((x) => (
                        <option
                          key={`${x.ref.kind}:${x.ref.id}`}
                          value={`${x.ref.kind}:${x.ref.id}`}
                        >
                          {x.label}
                        </option>
                      ))}
                  </optgroup>
                ))}
              </select>
            </label>
          </div>
          <div className="tabs" style={{ padding: '0 var(--s-5)' }} role="tablist">
            {(target.kind === 'item'
              ? (['question', 'explanation', 'details', 'json'] as const)
              : (['question', 'json'] as const)
            ).map((t) => (
              <button
                key={t}
                type="button"
                role="tab"
                aria-selected={tab === t}
                onClick={() => setTab(t)}
              >
                {t === 'question'
                  ? target.kind === 'item'
                    ? 'Question'
                    : 'Content'
                  : t === 'json'
                    ? 'JSON'
                    : t === 'explanation'
                      ? 'Explanation'
                      : 'Details'}
              </button>
            ))}
          </div>
          <div className="pane-body">
            {tab === 'json' ? (
              <JsonEditor
                source={source}
                onChange={setSource}
                disabled={!editable}
                target={target}
              />
            ) : (
              <EditorFor
                target={target}
                tab={tab === 'explanation' || tab === 'details' ? tab : 'question'}
                source={source}
                onChange={setSource}
                disabled={!editable}
              />
            )}
            <Checks saved={saved} problems={problems} edited={source} dirty={dirty} onGo={go} />
          </div>
        </section>

        <aside className="pane" data-pane="preview" aria-label="Live preview">
          <div className="pane-head">
            <span>Live preview</span>
          </div>
          <div className="pane-body">
            <Preview source={source} target={target} />
            <p className="small t3" style={{ textAlign: 'center' }}>
              Maths is drawn here as a learner sees it. The key is shown because you are the author.
            </p>
          </div>
        </aside>
      </div>

      {dialog === 'save' ? (
        <SaveDialog
          source={source}
          base={detail.version}
          subjectId={subjectId}
          onClose={() => setDialog(null)}
          onSaved={(id) => {
            leaving.current = true;
            navigate(
              `/studio/authoring/${encodeURIComponent(subjectId)}/${encodeURIComponent(id)}`,
            );
          }}
          onJump={(r) => {
            setDialog(null);
            go(r);
          }}
        />
      ) : null}
      {dialog === 'submit' ? (
        <SubmitDialog
          subjectId={subjectId}
          versionId={version.id}
          onClose={() => setDialog(null)}
          onDone={() => {
            setDialog(null);
            reload();
          }}
        />
      ) : null}
      {blocker.state === 'blocked' ? (
        <Dialog title="Leave without saving?" onClose={() => blocker.reset()}>
          <p className="t2">
            Your edits to this draft have not been saved. They will be lost if you leave.
          </p>
          <div className="actions">
            <button type="button" className="btn" onClick={() => blocker.reset()}>
              Keep editing
            </button>
            <button type="button" className="btn btn-danger" onClick={() => blocker.proceed()}>
              Discard changes
            </button>
          </div>
        </Dialog>
      ) : null}
    </>
  );
}

function EditorFor({
  target,
  tab,
  ...p
}: {
  target: EntityRef;
  tab: 'question' | 'explanation' | 'details';
  source: UnitSource;
  onChange: (s: UnitSource) => void;
  disabled: boolean;
}) {
  switch (target.kind) {
    case 'item':
      return <ItemEditor id={target.id} tab={tab} {...p} />;
    case 'lesson':
      return <LessonEditor id={target.id} {...p} />;
    case 'example':
      return <ExampleEditor id={target.id} {...p} />;
    case 'misconception':
      return <MisconceptionEditor id={target.id} {...p} />;
    case 'unit':
      return <UnitEditor {...p} />;
  }
}

/** Reasons are recorded in the audit log, so the server asks for one of at least five characters. */
function ReasonField({
  value,
  onChange,
  label,
}: {
  value: string;
  onChange: (v: string) => void;
  label: string;
}) {
  return (
    <div className="field">
      <label className="label" htmlFor="reason">
        {label}
      </label>
      <input
        id="reason"
        className="input"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        autoComplete="off"
      />
      <span className="hint">Recorded in the audit log. At least 5 characters.</span>
    </div>
  );
}

function SaveDialog({
  source,
  base,
  subjectId,
  onClose,
  onSaved,
  onJump,
}: {
  source: UnitSource;
  base: VersionDetail['version'];
  subjectId: string;
  onClose: () => void;
  onSaved: (id: string) => void;
  onJump: (r: EntityRef) => void;
}) {
  const { api } = useAuth();
  const [reason, setReason] = useState('');
  // Versions are never overwritten, so a save made while others exist becomes a separate draft. Say so.
  const [newer, setNewer] = useState(0);
  useEffect(() => {
    let live = true;
    api
      .versions(subjectId)
      .then((r) => {
        if (live)
          setNewer(
            r.versions.filter((v) => v.unitId === base.unitId && v.createdAt > base.createdAt)
              .length,
          );
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [api, subjectId, base.unitId, base.createdAt]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<{ path: string; message: string }[]>([]);
  const ready = reason.trim().length >= 5;

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    setFields([]);
    try {
      const created = await api.createVersion(subjectId, source, reason.trim(), base.id);
      onSaved(created.id);
    } catch (err) {
      setBusy(false);
      setError(studioMessage(err));
      if (err instanceof ApiError && err.status === 400) setFields(err.fieldErrors);
    }
  };
  return (
    <Dialog title="Save draft" onClose={onClose} busy={busy}>
      <form className="stack" onSubmit={(e) => void save(e)}>
        <p className="t2">
          A version is never overwritten. Saving files your edits as a new draft version, and the
          server checks it straight away.
        </p>
        {newer > 0 ? (
          <div className="alert warn" role="status">
            {newer === 1
              ? 'Another version of this unit was'
              : `${newer} other versions of this unit were`}{' '}
            saved after the one you started from. Nothing is overwritten: your edits become a
            separate draft, based on this version, and you can compare them in the version list.
          </div>
        ) : null}
        <ReasonField label="What changed?" value={reason} onChange={setReason} />
        {error ? (
          <div className="alert err" role="alert">
            {error}
          </div>
        ) : null}
        {fields.length ? (
          <ul className="checks" aria-label="Problems with this document">
            {fields.slice(0, 12).map((f, n) => {
              const at = locatePath(source, f.path);
              return (
                <li key={n} className="w err">
                  <Icon name="alert" />
                  <span>
                    {at.where ? (
                      <button
                        type="button"
                        className="link-btn"
                        onClick={() => onJump(at.where as EntityRef)}
                      >
                        {at.label}
                      </button>
                    ) : (
                      <b>{at.label ?? 'Document'}</b>
                    )}
                    {` · ${f.path}: ${f.message}`}
                  </span>
                </li>
              );
            })}
          </ul>
        ) : null}
        <div className="actions">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={!ready || busy}>
            {busy ? 'Saving…' : 'Save draft'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function SubmitDialog({
  subjectId,
  versionId,
  onClose,
  onDone,
}: {
  subjectId: string;
  versionId: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const { api } = useAuth();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ready = reason.trim().length >= 5;
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    try {
      await api.submitVersion(subjectId, versionId, reason.trim());
      onDone();
    } catch (err) {
      setBusy(false);
      setError(studioMessage(err));
    }
  };
  return (
    <Dialog title="Submit for review" onClose={onClose} busy={busy}>
      <form className="stack" onSubmit={(e) => void submit(e)}>
        <p className="t2">
          This sends the saved version to a second person for review. It can no longer be edited; a
          later change is a new version. You cannot approve your own work.
        </p>
        <ReasonField label="Note for the reviewer" value={reason} onChange={setReason} />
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
            {busy ? 'Submitting…' : 'Submit for review'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
