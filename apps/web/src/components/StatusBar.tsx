import { href } from '../lib/route';
import { useApp } from '../state';
import { Icon } from '../ui/Icon';

/** Offline, draft-content and unsynced-answer notices. These are the only places the sync state is explained. */
export function StatusBar() {
  const { online, pending, syncNow, pack, auth } = useApp();
  const draft = pack?.manifest.status !== 'approved';
  const ended = auth.status === 'expired';
  if (online && pending === 0 && !draft && !ended) return null;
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
      {ended && (
        <p className="alert warn" role="status">
          <Icon name="lock" />
          <span>Your session ended, so nothing is syncing. Your work is kept on this device.</span>
          <a className="btn btn-sm" href={href.account()}>
            Sign in again
          </a>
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
