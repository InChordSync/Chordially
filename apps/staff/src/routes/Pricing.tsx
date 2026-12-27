import { useState } from 'react';
import type { FormEvent } from 'react';
import { useAuth } from '../auth/AuthProvider';
import { ApiError } from '../lib/api';
import type { AccessMode, PricedSubject } from '../lib/api';
import { describeError } from '../lib/messages';
import { useAsync } from '../lib/useAsync';
import { EmptyState, ErrorState, LoadingRows } from '../ui/States';

/** Why the typed price cannot be saved, or null. The server applies the same rule and has the last word. */
export function priceProblem(value: string): string | null {
  const v = value.trim();
  if (!v) return 'Enter a price in USDC.';
  if (!/^\d{1,9}(\.\d{1,7})?$/.test(v))
    return 'Use digits and at most 7 decimal places, for example 5 or 2.50.';
  if (Number(v) <= 0) return 'The price must be more than 0.';
  if (Number(v) > 10_000) return 'The price cannot be more than 10000 USDC.';
  return null;
}

const saveProblem = (e: unknown) => {
  if (!(e instanceof ApiError))
    return "Can't reach the server. Nothing was changed: check your connection and try again.";
  if (e.status === 403) return "You don't have permission to change pricing for this subject.";
  if (e.title === 'invalid_price') return 'The server did not accept that price.';
  if (e.status === 400) return e.fieldErrors[0]?.message ?? 'The server did not accept the change.';
  if (e.status === 404) return 'That subject no longer exists.';
  return 'The server could not save the change. Nothing is assumed to have changed.';
};

/** Subject access and pricing. A price belongs to a subject, never to one of its units. */
export function Pricing() {
  const { api } = useAuth();
  const data = useAsync(() => api.pricing(), 'pricing');
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Subject access &amp; pricing</h1>
          <p className="t2">
            One purchase unlocks all currently released units in a subject and future units added to
            it. Access is permanent and the charge is one-time, paid in USDC on Stellar Testnet. A
            price change never affects anyone who has already bought the subject.
          </p>
        </div>
      </div>
      {data.status === 'loading' ? <LoadingRows rows={3} /> : null}
      {data.status === 'error' ? (
        <div className="card">
          <ErrorState
            title="Could not load subjects"
            detail={describeError(data.error)}
            onRetry={data.reload}
          />
        </div>
      ) : null}
      {data.status === 'ready' && data.data.subjects.length === 0 ? (
        <div className="card">
          <EmptyState icon="rocket" title="No subjects yet">
            A subject appears here once a unit of it has been published.
          </EmptyState>
        </div>
      ) : null}
      {data.status === 'ready' ? (
        <div className="stack-lg">
          {data.data.subjects.map((s) => (
            <SubjectPrice key={s.subjectId} subject={s} />
          ))}
        </div>
      ) : null}
    </>
  );
}

function SubjectPrice({ subject }: { subject: PricedSubject }) {
  const { api } = useAuth();
  const [saved, setSaved] = useState<{ accessMode: AccessMode; priceUsdc: string | null }>(subject);
  const [mode, setMode] = useState<AccessMode>(subject.accessMode);
  const [price, setPrice] = useState(subject.priceUsdc ?? '');
  const [reason, setReason] = useState('');
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const id = (field: string) => `${field}-${subject.subjectId}`;
  const priceError = mode === 'paid' ? priceProblem(price) : null;
  const reasonError = reason.trim().length < 5 ? 'Give a reason of at least 5 characters.' : null;

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    setResult(null);
    if (priceError || reasonError) return;
    setBusy(true);
    try {
      const next = await api.setPricing(subject.subjectId, {
        accessMode: mode,
        reason: reason.trim(),
        ...(mode === 'paid' ? { priceUsdc: price.trim() } : {}),
      });
      setSaved(next);
      setPrice(next.priceUsdc ?? '');
      setReason('');
      setTried(false);
      setResult({
        ok: true,
        text:
          next.accessMode === 'paid'
            ? `Saved. ${subject.name} costs ${next.priceUsdc} USDC.`
            : `Saved. ${subject.name} is free.`,
      });
    } catch (err) {
      setResult({ ok: false, text: saveProblem(err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card" aria-labelledby={id('name')}>
      <div className="card-head">
        <h2 id={id('name')} className="h3">
          {subject.name}
        </h2>
        <span className={`badge ${saved.accessMode === 'paid' ? 'warn' : 'ok'}`}>
          {saved.accessMode === 'paid' ? `Paid · ${saved.priceUsdc} USDC` : 'Free'}
        </span>
      </div>
      <div className="card-body">
        <p className="small t2">
          {subject.units.length === 0
            ? 'No released units yet.'
            : `${subject.units.length} released ${subject.units.length === 1 ? 'unit' : 'units'}: ${subject.units.map((u) => u.title).join(', ')}`}
        </p>
        {subject.canManage ? (
          <form onSubmit={(e) => void save(e)} noValidate>
            <fieldset className="row" style={{ gap: 'var(--s-4)', border: 0, padding: 0 }}>
              <legend className="label">Access</legend>
              {(['free', 'paid'] as const).map((m) => (
                <label key={m} className="row" style={{ gap: 'var(--s-2)' }}>
                  <input
                    type="radio"
                    name={id('mode')}
                    checked={mode === m}
                    onChange={() => setMode(m)}
                  />
                  {m === 'free' ? 'Free' : 'Paid'}
                </label>
              ))}
            </fieldset>
            {mode === 'paid' ? (
              <div className="field" style={{ maxWidth: '16rem' }}>
                <label className="label" htmlFor={id('price')}>
                  Price (USDC), for the whole subject
                </label>
                <input
                  id={id('price')}
                  className="input"
                  inputMode="decimal"
                  value={price}
                  aria-invalid={tried && !!priceError}
                  aria-describedby={tried && priceError ? id('price-error') : undefined}
                  onChange={(e) => setPrice(e.target.value)}
                />
                {tried && priceError ? (
                  <p id={id('price-error')} className="small" role="alert">
                    {priceError}
                  </p>
                ) : null}
              </div>
            ) : null}
            <div className="field" style={{ maxWidth: '28rem' }}>
              <label className="label" htmlFor={id('reason')}>
                Reason for the change (kept in the audit log)
              </label>
              <input
                id={id('reason')}
                className="input"
                value={reason}
                aria-invalid={tried && !!reasonError}
                onChange={(e) => setReason(e.target.value)}
              />
              {tried && reasonError ? (
                <p className="small" role="alert">
                  {reasonError}
                </p>
              ) : null}
            </div>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {busy ? 'Saving…' : 'Save'}
            </button>
          </form>
        ) : (
          <p className="small t3">You can see this price but not change it.</p>
        )}
        {result ? (
          <div
            className={`alert ${result.ok ? 'ok' : 'err'}`}
            role={result.ok ? 'status' : 'alert'}
          >
            {result.text}
          </div>
        ) : null}
      </div>
    </section>
  );
}
