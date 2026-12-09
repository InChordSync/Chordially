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
}
export interface AnswerOutcome extends MarkResult {
  key: ItemKey;
}

export interface AppState {
  status: 'loading' | 'ready' | 'error';
  error?: string;
  pack?: LoadedPack;
  keys: Map<string, ItemKey> | null;
  evidence: LocalEvidence[];
  local: LocalProgress;
  server?: ProgressResponse;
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
  const [evidence, setEvidence] = useState<LocalEvidence[]>([]);
  const [server, setServer] = useState<ProgressResponse>();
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
        setPack(loaded);
        setKeys(k);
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

  const record = useCallback(
    async (input: AnswerInput): Promise<AnswerOutcome> => {
      const store = storeRef.current;
      const key = keys?.get(input.itemId);
      const deviceId = deviceRef.current;
      if (!store || !pack || !deviceId) throw new Error('App is not ready');
      if (!key)
        throw new Error('Answer keys are not on this device yet. Connect once to download them.');
      const marked = mark(key, input.response);
      const answeredAt = input.answeredAt ?? Date.now();
      // Elapsed time the question was on screen. A best-effort figure; the server only bounds-checks it.
      const activeMs = Math.max(0, Math.min(answeredAt - input.presentedAt, 86_400_000));
      if (marked.recognised) {
        await store.addEvidence({
          evidenceId: crypto.randomUUID(),
          deviceId,
          deviceSeq: await store.nextSeq(),
          itemId: input.itemId,
          packVersion: pack.manifest.packVersion,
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
    evidence,
    local,
    server,
    online,
    pending,
    record,
    syncNow,
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
