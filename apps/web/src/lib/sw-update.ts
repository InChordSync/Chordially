import { useSyncExternalStore } from 'react';

/**
 * A new version of the app has been downloaded and is waiting. It never takes over on its own: the waiting service
 * worker activates only when the learner chooses to update (or every tab of the app is closed), so a question, an exam or
 * an answer that is still being saved is never interrupted by new code or new content.
 */
let waiting = false;
let apply: ((reload?: boolean) => Promise<void>) | undefined;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function updateReady(activate: (reload?: boolean) => Promise<void>) {
  apply = activate;
  waiting = true;
  emit();
}

export function useUpdateWaiting(): boolean {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => waiting,
    () => false,
  );
}

/** Saves what is pending, then hands control to the waiting version, which reloads the page. */
export async function applyUpdate(beforeActivate: () => Promise<void>) {
  if (!apply) return;
  await beforeActivate();
  await apply(true);
  // If the new version had already taken over (the page was not yet controlled), nothing reloads the page: do it here.
  setTimeout(() => window.location.reload(), RELOAD_FALLBACK_MS);
}

const RELOAD_FALLBACK_MS = 3000;

/** Test seam: forget any waiting update. */
export function resetUpdate() {
  waiting = false;
  apply = undefined;
  emit();
}

/** How often an open app asks whether a new version has been published. */
export const UPDATE_CHECK_MS = 60 * 60 * 1000;
