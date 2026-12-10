import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';

/** Reads one key of the learner app's own IndexedDB key-value store, as the app saved it. */
export function readKv<T>(page: Page, key: string): Promise<T | undefined> {
  return page.evaluate(
    (k) =>
      new Promise<T | undefined>((resolve, reject) => {
        const open = indexedDB.open('chordially');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const req = db.transaction('kv').objectStore('kv').get(k);
          req.onsuccess = () => {
            resolve(req.result as T | undefined);
            db.close();
          };
          req.onerror = () => reject(req.error);
        };
      }),
    key,
  );
}

/**
 * Waits until the running exam's position has reached the device's database. The app saves after every change without
 * blocking the screen; a reload in the same instant as a tap can end that write before it commits, so tests that reload
 * wait for what they then expect to see restored.
 */
export async function examSaved(page: Page, index: number) {
  await expect
    .poll(
      async () =>
        (await readKv<{ exams: { status: string; index: number }[] }>(page, 'learner'))?.exams.find(
          (e) => e.status === 'active',
        )?.index,
      { timeout: 10_000 },
    )
    .toBe(index);
}

/** The answers in the device's outbox, as the app stored them. */
export function readEvidence(
  page: Page,
): Promise<{ evidenceId: string; synced: number; rejectedReason?: string }[]> {
  return page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open('chordially');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const req = db.transaction('evidence').objectStore('evidence').getAll();
          req.onsuccess = () => {
            resolve(req.result);
            db.close();
          };
          req.onerror = () => reject(req.error);
        };
      }),
  );
}
