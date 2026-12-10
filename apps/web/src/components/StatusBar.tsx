import { useState } from 'react';
import { href } from '../lib/route';
import { useApp } from '../state';
import { Icon } from '../ui/Icon';

/** Offline, draft-content and unsynced-answer notices. These are the only places the sync state is explained. */
export function StatusBar() {
  const { online, pending, syncNow, pack, auth, deviceIssue, relinkDevice } = useApp();
  const [relinkFailed, setRelinkFailed] = useState(false);
  const draft = pack?.manifest.status !== 'approved';
  const ended = auth.status === 'expired';
  if (online && pending === 0 && !draft && !ended && !deviceIssue) return null;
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
      {deviceIssue && (
        <p className="alert warn" role="alert">
          <Icon name="lock" />
          <span>
            This device was unlinked from your account, so it is not syncing.{' '}
            {pending > 0
              ? `${pending} answer${pending === 1 ? ' is' : 's are'} saved here and ${pending === 1 ? 'is' : 'are'} not in your account yet.`
              : 'Nothing is waiting.'}{' '}
            {relinkFailed && 'Could not link it just now. Check your connection and try again. '}
            Linking it again gives it a new identity; the answers then sync and the server re-checks
            them.
          </span>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              setRelinkFailed(false);
              relinkDevice().catch(() => setRelinkFailed(true));
            }}
          >
            Link this device again
          </button>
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
