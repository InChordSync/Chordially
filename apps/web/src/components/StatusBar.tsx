import { useApp } from '../state';
import { Icon } from '../ui/Icon';

/** Offline, draft-content and unsynced-answer notices. These are the only places the sync state is explained. */
export function StatusBar() {
  const { online, pending, syncNow, pack } = useApp();
  const draft = pack?.manifest.status !== 'approved';
  if (online && pending === 0 && !draft) return null;
  return (
    <div className="status-stack">
      {draft && (
        <p className="alert info" role="note">
          <Icon name="info" />
          <span>Draft content: questions are machine-checked and await human review.</span>
        </p>
      )}
      {!online && (
        <p className="alert warn" role="status">
          <Icon name="wifioff" />
          <span>You are offline. You can keep working; answers sync when you reconnect.</span>
        </p>
      )}
      {pending > 0 && (
        <p className="alert info" role="status">
          <Icon name="download" />
          <span>
            {pending} answer{pending === 1 ? '' : 's'} saved on this device, waiting to sync.
          </span>
          {online && (
            <button type="button" className="btn btn-sm" onClick={() => void syncNow()}>
              Sync now
            </button>
          )}
        </p>
      )}
    </div>
  );
}
