import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../../auth/AuthProvider';
import { ApiError } from '../../lib/api';
import type { VersionSummary } from '../../lib/api';
import { describeError, studioMessage } from '../../lib/messages';
import { studioSubjects } from '../../lib/permissions';
import { locatePath, looksLikeUnit, parseJson, subjectName, unitName } from '../../lib/unit';
import type { UnitSource } from '../../lib/unit';
import { useAsync } from '../../lib/useAsync';
import { Dialog } from '../../ui/Dialog';
import { Icon } from '../../ui/Icon';
import { EmptyState, ErrorState, LoadingRows } from '../../ui/States';
import { CheckBadge, VersionBadge, when } from '../../ui/VersionBadge';
import { DEFAULT_SUBJECT } from '../StudioOverview';

interface UnitGroup {
  unitId: string;
  versions: VersionSummary[];
}

/** Versions grouped by unit, newest first inside each, units ordered by their latest change. */
export function groupByUnit(versions: VersionSummary[]): UnitGroup[] {
  const map = new Map<string, VersionSummary[]>();
  for (const v of versions) map.set(v.unitId, [...(map.get(v.unitId) ?? []), v]);
  return [...map.entries()]
    .map(([unitId, vs]) => ({
      unitId,
      versions: vs.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)),
    }))
    .sort((a, b) => Date.parse(b.versions[0]!.createdAt) - Date.parse(a.versions[0]!.createdAt));
}

const openPath = (subject: string, id: string) =>
  `/studio/authoring/${encodeURIComponent(subject)}/${encodeURIComponent(id)}`;

export function AuthoringHome() {
  const { state, api } = useAuth();
  const [params, setParams] = useSearchParams();
  const [dialog, setDialog] = useState<'copy' | 'import' | null>(null);
  const assignments = state.status === 'authenticated' ? state.me.assignments : [];
  const me = state.status === 'authenticated' ? state.me.id : '';
  const subjects = studioSubjects(assignments, DEFAULT_SUBJECT);
  const requested = params.get('subject');
  const subject = requested && subjects.includes(requested) ? requested : (subjects[0] ?? '');
  const data = useAsync(() => api.versions(subject), subject);

  const groups = data.status === 'ready' ? groupByUnit(data.data.versions) : [];
  const wanted = params.get('unit');
  const unit = groups.find((g) => g.unitId === wanted) ?? groups[0];
  const pick = (patch: Record<string, string>) =>
    setParams({ subject, ...(wanted ? { unit: wanted } : {}), ...patch });

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Authoring</h1>
          <p className="t2">{subjectName(subject)} · choose a unit, then open or start a version</p>
        </div>
        <div className="row">
          {subjects.length > 1 ? (
            <div className="field" style={{ minWidth: '12rem' }}>
              <label className="label" htmlFor="subject">
                Subject
              </label>
              <select
                id="subject"
                className="select"
                value={subject}
                onChange={(e) => setParams({ subject: e.target.value })}
              >
                {subjects.map((s) => (
                  <option key={s} value={s}>
                    {subjectName(s)}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
          <button type="button" className="btn btn-sm" onClick={() => setDialog('import')}>
            <Icon name="download" size="sm" /> Import unit JSON
          </button>
        </div>
      </div>

      {data.status === 'loading' ? <LoadingRows rows={5} /> : null}
      {data.status === 'error' ? (
        <div className="card">
          <ErrorState
            title="Could not load versions"
            detail={describeError(data.error)}
            onRetry={data.reload}
          />
        </div>
      ) : null}
      {data.status === 'ready' && groups.length === 0 ? (
        <EmptyState
          icon="pen"
          title="No units in this subject yet"
          action={
            <button type="button" className="btn btn-primary" onClick={() => setDialog('import')}>
              Import unit JSON
            </button>
          }
        >
          Import a unit document to create its first draft. Every later change is a new version.
        </EmptyState>
      ) : null}

      {data.status === 'ready' && unit ? (
        <div className="authoring-grid">
          <nav className="card" aria-label="Units">
            <div className="card-head">
              <h3>Units</h3>
              <span className="small t3">{groups.length}</span>
            </div>
            <ul className="plain unit-list">
              {groups.map((g) => (
                <li key={g.unitId}>
                  <button
                    type="button"
                    className="unit-pick"
                    aria-current={g.unitId === unit.unitId ? 'true' : undefined}
                    onClick={() => pick({ unit: g.unitId })}
                  >
                    <b>{unitName(g.unitId)}</b>
                    <span className="small t3">
                      {g.versions.length} {g.versions.length === 1 ? 'version' : 'versions'} ·
                      latest {g.versions[0]!.label}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </nav>

          <section className="card" aria-labelledby="unit-h">
            <div className="card-head">
              <h3 id="unit-h">{unitName(unit.unitId)}</h3>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={() => setDialog('copy')}
              >
                <Icon name="plus" size="sm" /> New draft from a version
              </button>
            </div>
            <ul className="plain" aria-label="Versions">
              {unit.versions.map((v) => (
                <li className="ver-row" key={v.id}>
                  <div>
                    <Link to={openPath(subject, v.id)}>
                      <b>{v.label}</b>
                    </Link>
                    <div className="meta">
                      <span>Saved {when(v.createdAt)}</span>
                      <span>{v.authorId === me ? 'By you' : 'By another author'}</span>
                      <span className="mono">{v.contentHash.slice(0, 8)}</span>
                    </div>
                  </div>
                  <div className="row">
                    <CheckBadge ok={v.validation.ok} count={v.validation.problems.length} />
                    <VersionBadge state={v.state} />
                  </div>
                </li>
              ))}
            </ul>
          </section>
        </div>
      ) : null}

      {dialog === 'copy' && unit ? (
        <CopyDialog
          subject={subject}
          versions={unit.versions}
          me={me}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog === 'import' ? (
        <ImportDialog subject={subject} onClose={() => setDialog(null)} />
      ) : null}
    </>
  );
}

/** A new draft that starts as an exact copy of an existing version, which stays untouched. */
/** While a version is in review the server shows its source only to its author. */
const readable = (v: VersionSummary, me: string) => v.state !== 'in_review' || v.authorId === me;

function CopyDialog({
  subject,
  versions,
  me,
  onClose,
}: {
  subject: string;
  versions: VersionSummary[];
  me: string;
  onClose: () => void;
}) {
  const { api } = useAuth();
  const navigate = useNavigate();
  const [base, setBase] = useState((versions.find((v) => readable(v, me)) ?? versions[0]!).id);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ready =
    reason.trim().length >= 5 &&
    readable(
      versions.find((v) => v.id === base)!,
      me,
    );

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    try {
      const { source } = await api.versionSource(subject, base);
      const created = await api.createVersion(subject, source, reason.trim(), base);
      navigate(openPath(subject, created.id));
    } catch (err) {
      setBusy(false);
      setError(studioMessage(err));
    }
  };
  return (
    <Dialog title="New draft from a version" onClose={onClose} busy={busy}>
      <form className="stack" onSubmit={(e) => void create(e)}>
        <p className="t2">
          Starts a new draft with the same content as the version you choose. The original is not
          changed.
        </p>
        <div className="field">
          <label className="label" htmlFor="base">
            Start from
          </label>
          <select
            id="base"
            className="select"
            value={base}
            onChange={(e) => setBase(e.target.value)}
          >
            {versions.map((v) => (
              <option key={v.id} value={v.id} disabled={!readable(v, me)}>
                {v.label} · {v.state.replace('_', ' ')} · {when(v.createdAt)}
                {readable(v, me) ? '' : ' · only its author can copy it'}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label className="label" htmlFor="reason">
            Why this draft?
          </label>
          <input
            id="reason"
            className="input"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            autoComplete="off"
          />
          <span className="hint">Recorded in the audit log. At least 5 characters.</span>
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
            {busy ? 'Creating…' : 'Create draft'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

/** Creates a draft from a unit document on disk or pasted, such as the golden unit's JSON. The server validates it. */
function ImportDialog({ subject, onClose }: { subject: string; onClose: () => void }) {
  const { api } = useAuth();
  const navigate = useNavigate();
  const [text, setText] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<{ path: string; message: string }[]>([]);
  const ready = reason.trim().length >= 5 && text.trim() !== '';

  const readFile = async (file: File | undefined) => {
    if (file) setText(await file.text());
  };
  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ready || busy) return;
    setError(null);
    setFields([]);
    const parsed = parseJson(text);
    if (!parsed.ok) return setError(`This is not valid JSON: ${parsed.message}`);
    if (!looksLikeUnit(parsed.value))
      return setError(
        'A unit document has five parts: unit, items, lessons, workedExamples and misconceptions.',
      );
    setBusy(true);
    try {
      const created = await api.createVersion(subject, parsed.value, reason.trim());
      navigate(openPath(subject, created.id));
    } catch (err) {
      setBusy(false);
      setError(studioMessage(err));
      if (err instanceof ApiError && err.status === 400) setFields(err.fieldErrors);
    }
  };
  return (
    <Dialog title="Import unit JSON" onClose={onClose} busy={busy}>
      <form className="stack" onSubmit={(e) => void create(e)}>
        <p className="t2">
          Paste a unit document or choose a file. It becomes a new draft; the server checks it and
          lists anything to fix.
        </p>
        <div className="field">
          <label className="label" htmlFor="unit-file">
            Unit file
          </label>
          <input
            id="unit-file"
            type="file"
            accept="application/json,.json"
            onChange={(e) => void readFile(e.target.files?.[0])}
          />
        </div>
        <div className="field">
          <label className="label" htmlFor="unit-json">
            Unit JSON
          </label>
          <textarea
            id="unit-json"
            className="textarea mono"
            rows={8}
            spellCheck={false}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </div>
        <div className="field">
          <label className="label" htmlFor="import-reason">
            Why this draft?
          </label>
          <input
            id="import-reason"
            className="input"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            autoComplete="off"
          />
          <span className="hint">Recorded in the audit log. At least 5 characters.</span>
        </div>
        {error ? (
          <div className="alert err" role="alert">
            {error}
          </div>
        ) : null}
        {fields.length ? (
          <ul className="checks" aria-label="Problems with this document">
            {fields.slice(0, 12).map((f, n) => {
              const doc = parseJson(text);
              const where =
                doc.ok && looksLikeUnit(doc.value)
                  ? locatePath(doc.value as UnitSource, f.path).label
                  : null;
              return (
                <li key={n} className="w err">
                  <Icon name="alert" />
                  <span>
                    {where ? <b>{where}</b> : null}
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
            {busy ? 'Creating…' : 'Create draft'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
