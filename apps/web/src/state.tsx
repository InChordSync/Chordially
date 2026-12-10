import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { ReactNode } from 'react';
import { mark } from '@chordially/assessment-core';
import type { MarkResult } from '@chordially/assessment-core';
import type { ExperienceMode, ItemKey, ProgressResponse } from '@chordially/contracts';
import { ApiClient } from './lib/api';
import { LocalStore, openAppDb } from './lib/db';
import type { LocalEvidence } from './lib/db';
import { loadKeys, loadPack } from './lib/pack';
import type { LoadedPack } from './lib/pack';
import { localProgress } from './lib/progress';
import type { LocalProgress } from './lib/progress';
import { emptyLearner, LEARNER_KEY, normaliseLearner } from './lib/learner';
import type { LearnerState } from './lib/learner';
import { ensureDeviceId, ensureProfile, getProfile } from './lib/session';
import { syncOutbox } from './lib/sync';

export interface AnswerInput {
  itemId: string;
  response: string;
  mode: ExperienceMode;
  assisted: boolean;
  guessed: boolean;
  /** When the question was shown (ms since epoch). The server bounds-checks it; it is never proof. */
  presentedAt: number;
  /** When the learner answered (ms since epoch). Defaults to now. */
  answeredAt?: number;
  /** Reserved up front by sessions that must never double-record (an exam). A repeat of an id is a no-op. */
  evidenceId?: string;
}
export interface AnswerOutcome extends MarkResult {
  key: ItemKey;
  /** The saved evidence id, when the answer was recognised. */
  evidenceId?: string;
}

export interface AppState {
  status: 'loading' | 'ready' | 'error';
  error?: string;
  pack?: LoadedPack;
  keys: Map<string, ItemKey> | null;
  /** The keys on this device are for older content than the pack in use, so none are used until it reconnects. */
  keysStale: boolean;
  evidence: LocalEvidence[];
  local: LocalProgress;
  server?: ProgressResponse;
  /** What the learner has done on this device: lessons, practice sessions, exams. */
  learner: LearnerState;
  updateLearner(change: (current: LearnerState) => LearnerState): void;
  online: boolean;
  pending: number;
  record(input: AnswerInput): Promise<AnswerOutcome>;
  syncNow(): Promise<void>;
}

const Ctx = createContext<AppState | null>(null);
export const useApp = (): AppState => {
  const v = useContext(Ctx);
  if (!v) throw new Error('useApp must be used inside AppProvider');
  return v;
};

export interface Deps {
  store?: LocalStore;
  fetchFn?: typeof fetch;
}

export function AppProvider({ children, deps }: { children: ReactNode; deps?: Deps }) {
  const [status, setStatus] = useState<AppState['status']>('loading');
  const [error, setError] = useState<string>();
  const [pack, setPack] = useState<LoadedPack>();
  const [keys, setKeys] = useState<Map<string, ItemKey> | null>(null);
  const [keysStale, setKeysStale] = useState(false);
  const packRef = useRef<LoadedPack | undefined>(undefined);
  const keysRef = useRef<Map<string, ItemKey> | null>(null);
  const [evidence, setEvidence] = useState<LocalEvidence[]>([]);
  const [server, setServer] = useState<ProgressResponse>();
  const [learner, setLearner] = useState<LearnerState>(emptyLearner);
  const learnerRef = useRef<LearnerState>(emptyLearner());
  const [online, setOnline] = useState(typeof navigator === 'undefined' ? true : navigator.onLine);
  const storeRef = useRef<LocalStore | undefined>(undefined);
  const tokenRef = useRef<string | undefined>(undefined);
  const deviceRef = useRef<string | undefined>(undefined);
  const syncing = useRef(false);
  const api = useMemo(() => new ApiClient(() => tokenRef.current, deps?.fetchFn), [deps?.fetchFn]);

  const refresh = useCallback(async () => {
    if (storeRef.current) setEvidence(await storeRef.current.allEvidence());
  }, []);

  const syncNow = useCallback(async () => {
    const store = storeRef.current;
    const deviceId = deviceRef.current;
    if (!store || !deviceId || syncing.current) return;
    syncing.current = true;
    try {
      let profile = await ensureProfile(store, api, deviceId).catch(() => undefined);
      tokenRef.current = profile?.token;
      if (!profile) return;
      // Keys that were missing or stale at start are fetched again as soon as the device is back online.
      if (!keysRef.current && packRef.current) {
        const k = await loadKeys(store, api, packRef.current);
        keysRef.current = k.keys;
        setKeys(k.keys);
        setKeysStale(k.stale);
      }
      let outcome = await syncOutbox(store, api);
      if (outcome === 'unauthorised') {
        await store.del('profile');
        profile = await ensureProfile(store, api, deviceId).catch(() => undefined);
        tokenRef.current = profile?.token;
        if (profile) outcome = await syncOutbox(store, api);
      }
      if (outcome === 'offline' || outcome === 'unauthorised' || outcome === 'rate_limited') return;
      setServer(await api.progress().catch(() => undefined));
    } finally {
      syncing.current = false;
      await refresh();
    }
  }, [api, refresh]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const store = deps?.store ?? new LocalStore(await openAppDb());
        storeRef.current = store;
        const loaded = await loadPack(store, deps?.fetchFn);
        const deviceId = await ensureDeviceId(store);
        deviceRef.current = deviceId;
        tokenRef.current = (await getProfile(store))?.token;
        if (!tokenRef.current) {
          const p = await ensureProfile(store, api, deviceId).catch(() => undefined);
          tokenRef.current = p?.token;
        }
        const k = await loadKeys(store, api, loaded);
        if (cancelled) return;
        packRef.current = loaded;
        keysRef.current = k.keys;
        learnerRef.current = normaliseLearner(await store.get(LEARNER_KEY));
        setLearner(learnerRef.current);
        setPack(loaded);
        setKeys(k.keys);
        setKeysStale(k.stale);
        await refresh();
        setStatus('ready');
        void syncNow();
      } catch (e) {
        if (!cancelled) {
          setError(e instanceof Error ? e.message : 'Could not start the app');
          setStatus('error');
        }
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const on = () => {
      setOnline(true);
      void syncNow();
    };
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, [syncNow]);

  // One write per change, applied in order, and never read back from React state: two changes in one tick both land.
  const updateLearner = useCallback((change: (current: LearnerState) => LearnerState) => {
    learnerRef.current = change(learnerRef.current);
    setLearner(learnerRef.current);
    void storeRef.current?.set(LEARNER_KEY, learnerRef.current);
  }, []);

  const record = useCallback(
    async (input: AnswerInput): Promise<AnswerOutcome> => {
      const store = storeRef.current;
      const key = keys?.get(input.itemId);
      const deviceId = deviceRef.current;
      if (!store || !pack || !deviceId) throw new Error('App is not ready');
      if (!key)
        throw new Error(
          'Answer keys for the current content are not on this device. Reconnect to download them.',
        );
      const marked = mark(key, input.response);
      const answeredAt = input.answeredAt ?? Date.now();
      // Elapsed time the question was on screen. A best-effort figure; the server only bounds-checks it.
      const activeMs = Math.max(0, Math.min(answeredAt - input.presentedAt, 86_400_000));
      if (marked.recognised) {
        const evidenceId = input.evidenceId ?? crypto.randomUUID();
        // A repeated id is the same answer delivered twice (a retried submission): keep the first, add nothing.
        if (await store.getEvidence(evidenceId)) return { ...marked, key, evidenceId };
        await store.addEvidence({
          evidenceId,
          deviceId,
          deviceSeq: await store.nextSeq(),
          itemId: input.itemId,
          packVersion: pack.manifest.packVersion,
          // The release this pack came from: the server marks against exactly this one, never a different release.
          ...(pack.manifest.release ? { releaseId: pack.manifest.release.id } : {}),
          mode: input.mode,
          response: input.response,
          assisted: input.assisted,
          guessed: input.guessed,
          presentedAt: new Date(input.presentedAt).toISOString(),
          answeredAt: new Date(answeredAt).toISOString(),
          activeMs,
          deviceNow: new Date().toISOString(),
          clientMark: marked.correct,
          correct: marked.correct,
          misconceptionId: marked.misconceptionId,
          synced: 0,
        });
        await refresh();
        void syncNow();
        return { ...marked, key, evidenceId };
      }
      return { ...marked, key };
    },
    [keys, pack, refresh, syncNow],
  );

  const local = useMemo(() => (pack ? localProgress(pack, evidence) : new Map()), [pack, evidence]);
  const pending = evidence.filter((e) => e.synced === 0).length;
  const value: AppState = {
    status,
    error,
    pack,
    keys,
    keysStale,
    evidence,
    local,
    server,
    learner,
    updateLearner,
    online,
    pending,
    record,
    syncNow,
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
