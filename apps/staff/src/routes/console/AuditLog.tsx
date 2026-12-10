import { useState } from 'react';
import { useAuth } from '../../auth/AuthProvider';
import type { AuditEvent, AuditFilter } from '../../lib/api';
import { consoleMessage } from '../../lib/messages';
import { EmptyState, ErrorState, LoadingRows } from '../../ui/States';
import { when } from './ReasonDialog';

const FIELDS: { key: keyof AuditFilter; label: string; placeholder: string }[] = [
  { key: 'actorId', label: 'Actor id', placeholder: 'Staff or learner id' },
  { key: 'action', label: 'Action', placeholder: 'e.g. role.assigned' },
  { key: 'subjectId', label: 'Subject', placeholder: 'e.g. mathematics' },
  { key: 'targetType', label: 'Resource type', placeholder: 'e.g. staff, flag' },
  { key: 'targetId', label: 'Resource id', placeholder: 'Exact id' },
];

/**
 * Audit search. Read-only: the log is append-only and there is no control here (or on the server) that changes it.
 * The server masks personal data in entries and never records note or finding text.
 */
export function AuditLog() {
  const { api, state } = useAuth();
  const mine = state.status === 'authenticated' ? state.me.assignments : [];
  const scopedOnly = !mine.some((a) => a.subjectId === '*' && a.role === 'platform_admin');
  const firstSubject = mine.find((a) => a.role === 'platform_admin')?.subjectId ?? '';
  const [form, setForm] = useState<Record<string, string>>(
    scopedOnly ? { subjectId: firstSubject } : {},
  );
  const [events, setEvents] = useState<AuditEvent[] | null>(null);
  const [next, setNext] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const filter = (): AuditFilter => {
    const f: AuditFilter = { limit: 50 };
    for (const { key } of FIELDS)
      if (form[key]?.trim()) (f as Record<string, string>)[key] = form[key].trim();
    if (form['from']) f.from = new Date(form['from']).toISOString();
    if (form['to']) f.to = new Date(form['to']).toISOString();
    return f;
  };
  const search = async (more = false) => {
    setBusy(true);
    setError(null);
    try {
      const res = await api.audit({ ...filter(), ...(more && next ? { beforeId: next } : {}) });
      setEvents(more && events ? [...events, ...res.events] : res.events);
      setNext(res.nextBeforeId);
    } catch (e) {
      setError(consoleMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Audit log</h1>
          <p className="t2">
            Every recorded action, newest first. Entries cannot be edited or deleted.
          </p>
        </div>
      </div>
      <form
        className="card card-body stack"
        aria-label="Search the audit log"
        onSubmit={(e) => {
          e.preventDefault();
          void search();
        }}
      >
        <div className="grid-3">
          {FIELDS.map((f) => (
            <div className="field" key={f.key}>
              <label className="label" htmlFor={`audit-${f.key}`}>
                {f.label}
              </label>
              <input
                id={`audit-${f.key}`}
                className="input"
                placeholder={f.placeholder}
                value={form[f.key] ?? ''}
                onChange={(e) => setForm({ ...form, [f.key]: e.target.value })}
              />
            </div>
          ))}
          <div className="field">
            <label className="label" htmlFor="audit-from">
              From
            </label>
            <input
              id="audit-from"
              className="input"
              type="datetime-local"
              value={form['from'] ?? ''}
              onChange={(e) => setForm({ ...form, from: e.target.value })}
            />
          </div>
          <div className="field">
            <label className="label" htmlFor="audit-to">
              To
            </label>
            <input
              id="audit-to"
              className="input"
              type="datetime-local"
              value={form['to'] ?? ''}
              onChange={(e) => setForm({ ...form, to: e.target.value })}
            />
          </div>
        </div>
        {scopedOnly ? (
          <p className="small t3">
            You administer one subject, so searches are limited to a subject you hold.
          </p>
        ) : null}
        <div>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? 'Searching…' : 'Search'}
          </button>
        </div>
      </form>

      <div style={{ marginTop: 'var(--s-6)' }}>
        {error ? (
          <div className="card">
            <ErrorState title="Search failed" detail={error} />
          </div>
        ) : null}
        {busy && !events ? <LoadingRows rows={4} /> : null}
        {events && events.length === 0 ? (
          <EmptyState icon="log" title="No matching events" />
        ) : null}
        {events && events.length > 0 ? (
          <div className="table-wrap">
            <table className="t">
              <caption className="sr-only">Audit events</caption>
              <thead>
                <tr>
                  <th scope="col">When</th>
                  <th scope="col">Action</th>
                  <th scope="col">Actor</th>
                  <th scope="col">Resource</th>
                  <th scope="col">Reason</th>
                  <th scope="col">Details</th>
                </tr>
              </thead>
              <tbody>
                {events.map((e) => (
                  <tr key={e.id}>
                    <td className="nowrap">{when(e.at)}</td>
                    <td className="mono primary">{e.action}</td>
                    <td className="small">
                      {e.actorType}
                      {e.actorId ? <span className="mono t3"> {e.actorId.slice(0, 8)}</span> : null}
                    </td>
                    <td className="small">
                      {e.targetType} <span className="mono t3">{e.targetId.slice(0, 12)}</span>
                    </td>
                    <td className="small">{e.reason ?? <span className="t3">—</span>}</td>
                    <td className="small mono t3">
                      {Object.keys(e.metadata).length ? JSON.stringify(e.metadata) : ''}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
        {next ? (
          <button
            type="button"
            className="btn"
            style={{ marginTop: 'var(--s-4)' }}
            disabled={busy}
            onClick={() => void search(true)}
          >
            Load older events
          </button>
        ) : null}
      </div>
    </>
  );
}
