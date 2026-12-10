import { useApp } from '../state';
import { Icon } from '../ui/Icon';

/**
 * Shown when answers cannot be checked on this device: no keys yet, or keys for older content than the lessons and
 * questions now in use. Keys are never reused across content, so the only way forward is to reconnect.
 */
export function KeysNotice({ then }: { then: string }) {
  const { keys, keysStale, online } = useApp();
  if (keys) return null;
  return (
    <p className="alert warn" role="alert">
      <Icon name="alert" />
      <span>
        {keysStale
          ? `The answer keys on this device are for older content, so they are not used. Reconnect to download the keys for the current content, then ${then}.`
          : `Answer keys are not on this device yet. Connect once to download them, then ${then}.`}
        {online ? '' : ' You are offline now.'}
      </span>
    </p>
  );
}
