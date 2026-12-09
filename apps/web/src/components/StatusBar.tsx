import { useApp } from '../state';

export function StatusBar() {
  const { online, pending, syncNow, pack } = useApp();
  return (
    <>
      {pack?.manifest.status !== 'approved' && (
        <p className="banner info" role="note">
          Draft content: questions are machine-checked and await human review.
        </p>
      )}
      {!online && (
        <p className="banner" role="status">
          You are offline. You can keep working; answers sync when you reconnect.
        </p>
      )}
      {pending > 0 && (
        <p className="banner info" role="status">
          {pending} answer{pending === 1 ? '' : 's'} saved on this device, waiting to sync.{' '}
          {online && (
            <button className="btn" onClick={() => void syncNow()}>
              Sync now
            </button>
          )}
        </p>
      )}
    </>
  );
}
