import { useState } from 'react';
import { useApp } from '../state';

/**
 * Records synthetic evidence through the real outbox and sync path, so offline behaviour can be exercised by hand or
 * by an automated browser. It writes in learn mode, which the server excludes from mastery (not_mastery_evidence),
 * so a test run never changes a learner's progress.
 */
export function Harness() {
  const { pack, keys, evidence, pending, online, record, syncNow } = useApp();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const items = pack ? [...pack.items.values()] : [];

  async function add(count: number) {
    if (items.length === 0 || !keys) {
      setMessage('The pack or its keys are not available yet.');
      return;
    }
    setBusy(true);
    try {
      for (let i = 0; i < count; i += 1) {
        const item = items[(evidence.length + i) % items.length]!;
        const response = item.choices?.[0]?.id ?? '1';
        await record({
          itemId: item.id,
          response,
          mode: 'learn',
          assisted: false,
          guessed: false,
          presentedAt: Date.now() - 5_000,
        });
      }
      setMessage(`Recorded ${count} synthetic record${count === 1 ? '' : 's'}.`);
    } finally {
      setBusy(false);
    }
  }

  const parked = evidence.filter((e) => e.synced === 1 && e.rejectedReason).length;
  const recent = [...evidence].sort((a, b) => b.deviceSeq - a.deviceSeq).slice(0, 20);
  return (
    <section aria-labelledby="harness-title">
      <h2 id="harness-title">Test harness</h2>
      <p>Developer tool. Not part of the learner experience.</p>
      <p data-testid="harness-counts">
        {evidence.length} recorded, {pending} waiting to sync, {parked} parked.{' '}
        {online ? 'Online' : 'Offline'}.
      </p>
      <div className="row">
        <button className="btn" disabled={busy} onClick={() => void add(1)}>
          Record 1
        </button>
        <button className="btn" disabled={busy} onClick={() => void add(10)}>
          Record 10
        </button>
        <button className="btn" disabled={busy} onClick={() => void syncNow()}>
          Sync now
        </button>
      </div>
      <p role="status">{message}</p>
      <ol aria-label="Recent synthetic records">
        {recent.map((e) => (
          <li key={e.evidenceId}>
            #{e.deviceSeq} {e.itemId}:{' '}
            {e.synced === 0
              ? 'waiting'
              : e.rejectedReason
                ? `parked (${e.rejectedReason})`
                : 'synced'}
          </li>
        ))}
      </ol>
    </section>
  );
}
