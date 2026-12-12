import { useState } from 'react';
import { activeExam } from '../lib/learner';
import { href } from '../lib/route';
import { applyUpdate, useUpdateWaiting } from '../lib/sw-update';
import { STORAGE_FAILED, useApp } from '../state';
import { isDemonstration } from '../lib/subjects';
import { Icon } from '../ui/Icon';

/** Offline, draft-content and unsynced-answer notices. These are the only places the sync state is explained. */
export function StatusBar() {
  const {
    online,
    pending,
    rejected,
    sync,
    storageIssue,
    syncNow,
    flush,
    pack,
    auth,
    deviceIssue,
    relinkDevice,
    learner,
  } = useApp();
  const [relinkFailed, setRelinkFailed] = useState(false);
  const updateWaiting = useUpdateWaiting();
  const draft = pack?.manifest.status !== 'approved';
  const ended = auth.status === 'expired';
  // An exam in progress is never interrupted by new code or content: the update waits until it is submitted.
  const examRunning = !!activeExam(learner);
  if (
    online &&
    pending === 0 &&
    rejected === 0 &&
    !draft &&
    !ended &&
    !deviceIssue &&
    !storageIssue &&
    !updateWaiting
  )
    return null;
  const waiting =
    sync.phase === 'retrying'
      ? ' The server did not respond; trying again automatically.'
      : sync.phase === 'stalled'
        ? ' The server has not responded for a while; automatic retries have paused.'
        : '';
  return (
    <div className="status-stack">
      {updateWaiting && (
        <p className="alert info" role="status" data-testid="update-ready">
          <Icon name="download" />
          <span>
            A new version of Chordially is ready.{' '}
            {examRunning
              ? 'It will be offered again after you submit your exam.'
              : 'Your saved work and waiting answers are kept.'}
          </span>
          {!examRunning && (
            <button type="button" className="btn btn-sm" onClick={() => void applyUpdate(flush)}>
              Update now
            </button>
          )}
        </p>
      )}
      {storageIssue && (
        <p className="alert warn" role="alert">
          <Icon name="info" />
          <span>{STORAGE_FAILED}</span>
        </p>
      )}
      {draft && (
        <p className="status-line" role="note">
          <Icon name="info" size="sm" />
          <span>
            {pack && isDemonstration(pack)
              ? 'Demonstration content: written to show how this subject looks, not reviewed curriculum.'
              : 'Draft content: questions are machine-checked and await human review.'}
          </span>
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
            {pending} answer{pending === 1 ? '' : 's'} saved on this device, waiting to sync. They
            count towards your progress once the server has checked them.
            {online && waiting}
          </span>
          {online && (
            <button type="button" className="btn btn-sm" onClick={() => void syncNow()}>
              Sync now
            </button>
          )}
        </p>
      )}
      {rejected > 0 && (
        <p className="alert warn" role="status" data-testid="sync-rejected">
          <Icon name="info" />
          <span>
            {rejected} answer{rejected === 1 ? ' was' : 's were'} not accepted by the server, so{' '}
            {rejected === 1 ? 'it does' : 'they do'} not count towards your progress. They stay on
            this device.
          </span>
        </p>
      )}
    </div>
  );
}
