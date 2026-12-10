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
import { ApiError } from './lib/api';
import { attachDevice, guestProof, HINT_KEY, toSession } from './lib/account';
import type { AccountHint, AccountSession, MergeNote } from './lib/account';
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

/** Who is using the app on this device. A guest needs no account for anything (AC-G-1). */
export type AuthState =
  | { status: 'guest' }
  | { status: 'account'; email: string; accountId: string }
  /** The account's session ended (signed out elsewhere, revoked, or expired): local work is kept but not synced. */
  | { status: 'expired'; email: string };

export interface AppState {
  auth: AuthState;
  /** For the account screens only. Every call is scoped by the server to the signed-in learner. */
  api: ApiClient;
  signIn(email: string, password: string): Promise<MergeNote>;
  register(email: string, password: string): Promise<MergeNote>;
  /**
   * Ends the session and forgets this learner on this device; the account and server data are untouched. Refused while
   * any answer has not yet been saved to the server, so signing out can never lose work.
   */
  signOut(): Promise<void>;
  /** Set while the server refuses this device because it was unlinked from the signed-in account. Answers are kept. */
  deviceIssue: 'unlinked' | undefined;
  /** Gives this device a new identity under the signed-in account, then sends the answers that were waiting. */
  relinkDevice(): Promise<void>;
  /** Deletes the account on the server, then forgets everything on this device. */
  deleteAccount(password: string): Promise<void>;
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
  const syncAgain = useRef(false);
  const updateLearnerRef = useRef<(change: (current: LearnerState) => LearnerState) => void>(
    () => undefined,
  );
  const syncNowRef = useRef<() => Promise<void>>(() => Promise.resolve());
  const accountRef = useRef<AccountSession | undefined>(undefined);
  const hintRef = useRef<AccountHint | undefined>(undefined);
  const [auth, setAuth] = useState<AuthState>({ status: 'guest' });
  const [deviceIssue, setDeviceIssue] = useState<'unlinked' | undefined>(undefined);
  const api = useMemo(() => new ApiClient(() => tokenRef.current, deps?.fetchFn), [deps?.fetchFn]);

  const activate = useCallback((session: AccountSession) => {
    accountRef.current = session;
    tokenRef.current = session.token;
    setAuth({ status: 'account', email: session.email, accountId: session.accountId });
  }, []);

  /** Renews the access token from the HttpOnly cookie. 'expired' means the server ended this session. */
  // Bumped whenever the learner signs in or out. A renewal that started before then belongs to a session that no longer
  // applies, and its outcome must not touch the new one.
  const sessionEpoch = useRef(0);
  const refreshing = useRef<Promise<'ok' | 'offline' | 'expired'> | undefined>(undefined);
  const refreshAccount = useCallback((): Promise<'ok' | 'offline' | 'expired'> => {
    // One renewal at a time: a second one would present the cookie the first is rotating and be refused.
    if (refreshing.current) return refreshing.current;
    const epoch = sessionEpoch.current;
    const superseded = () => epoch !== sessionEpoch.current;
    const settled = (): 'ok' | 'expired' => (accountRef.current ? 'ok' : 'expired');
    const attempt = async (retry: boolean): Promise<'ok' | 'offline' | 'expired'> => {
      try {
        const renewed = toSession(await api.refreshSession());
        if (superseded()) return settled();
        activate(renewed);
        return 'ok';
      } catch (e) {
        if (superseded()) return settled();
        if (e instanceof ApiError && e.status === 401) {
          // Another tab of this browser may have rotated the cookie an instant ago: the next try carries the new one.
          if (retry) {
            await new Promise((r) => setTimeout(r, 300));
            return superseded() ? settled() : attempt(false);
          }
          accountRef.current = undefined;
          tokenRef.current = undefined;
          setAuth({ status: 'expired', email: hintRef.current?.email ?? '' });
          return 'expired';
        }
        return 'offline';
      }
    };
    const run = attempt(true).finally(() => {
      refreshing.current = undefined;
    });
    refreshing.current = run;
    return run;
  }, [api, activate]);

  const refresh = useCallback(async () => {
    if (storeRef.current) setEvidence(await storeRef.current.allEvidence());
  }, []);

  /** Lesson activity (FR-057): completions go to the server, and the server's record comes back. Not evidence. */
  const reconcileLessons = useCallback(async () => {
    const release = packRef.current?.manifest.release?.id;
    const pending = Object.entries(learnerRef.current.lessons).filter(
      ([, p]) => p.completedAt && !p.completionSynced,
    );
    try {
      const res = pending.length
        ? await api.putCompletions(
            pending.map(([lessonId, p]) => ({
              lessonId,
              ...(release ? { releaseId: release } : {}),
              completedAt: new Date(p.completedAt as number).toISOString(),
              stepsDone: p.stepsDone.length,
            })),
          )
        : await api.completions();
      const onServer = new Map(
        res.completions
          .filter((c) => (c.releaseId ?? undefined) === release)
          .map((c) => [c.lessonId, c]),
      );
      const changed = [...onServer.keys()].some((id) => {
        const mine = learnerRef.current.lessons[id];
        return !mine?.completedAt || !mine.completionSynced;
      });
      if (!changed) return;
      updateLearnerRef.current((s) => {
        const lessons = { ...s.lessons };
        for (const [id, c] of onServer) {
          const prev = lessons[id];
          lessons[id] = {
            stepsDone: prev?.stepsDone ?? [],
            step: prev?.step ?? 0,
            checkpoints: prev?.checkpoints ?? {},
            ...prev,
            completedAt: prev?.completedAt ?? Date.parse(c.completedAt),
            completionSynced: true,
            updatedAt: prev?.updatedAt ?? Date.now(),
          };
        }
        return { ...s, lessons };
      });
    } catch {
      // Offline or refused: the completion stays on the device and goes up with the next sync.
    }
  }, [api]);

  const runSync = useCallback(async () => {
    const store = storeRef.current;
    const deviceId = deviceRef.current;
    if (!store || !deviceId) return;
    if (hintRef.current) {
      // Signed in: renew the short-lived token from the cookie when there is none or it is about to end.
      const session = accountRef.current;
      if (!session || Date.parse(session.expiresAt) - Date.now() < 60_000)
        if ((await refreshAccount()) !== 'ok') return;
    } else {
      const profile = await ensureProfile(store, api, deviceId).catch(() => undefined);
      if (profile?.deviceId) deviceRef.current = profile.deviceId;
      tokenRef.current = profile?.token;
      if (!profile) return;
    }
    // Keys that were missing or stale at start are fetched again as soon as the device is back online.
    if (!keysRef.current && packRef.current) {
      const k = await loadKeys(store, api, packRef.current);
      keysRef.current = k.keys;
      setKeys(k.keys);
      setKeysStale(k.stale);
    }
    // Answers left under an earlier identity of this device are adopted by the current one, in order. The server decides
    // whether this device is the learner's own and how far to trust them.
    if (await store.strayCount(deviceRef.current as string))
      await store.restampUnsynced(deviceRef.current as string);
    let outcome = await syncOutbox(store, api);
    if (outcome === 'device_refused' && hintRef.current) {
      // Either this device was never registered to the account (registering is safe to repeat), or it was unlinked, which
      // is never undone silently: the learner chooses to link it again.
      const registered = await api.registerDevice(deviceRef.current as string).then(
        () => true,
        (e: unknown) => {
          if (e instanceof ApiError) return false;
          throw e;
        },
      );
      if (registered) outcome = await syncOutbox(store, api);
    }
    setDeviceIssue(outcome === 'device_refused' && hintRef.current ? 'unlinked' : undefined);
    if (outcome === 'unauthorised') {
      if (hintRef.current) {
        if ((await refreshAccount()) === 'ok') outcome = await syncOutbox(store, api);
      } else {
        // The credential was refused: renew it with proof of this device, or start a new identity if there is none.
        const profile = await ensureProfile(store, api, deviceRef.current as string, {
          force: true,
        }).catch(() => undefined);
        if (profile?.deviceId) deviceRef.current = profile.deviceId;
        tokenRef.current = profile?.token;
        if (profile) outcome = await syncOutbox(store, api);
      }
    }
    if (
      outcome === 'offline' ||
      outcome === 'unauthorised' ||
      outcome === 'rate_limited' ||
      outcome === 'device_refused'
    )
      return;
    await reconcileLessons();
    setServer(await api.progress().catch(() => undefined));
  }, [api, refreshAccount, reconcileLessons]);

  const syncNow = useCallback(async () => {
    if (!storeRef.current || !deviceRef.current) return;
    // A request that arrives mid-sync (an answer, a completed lesson) is not dropped: the sync runs once more.
    if (syncing.current) {
      syncAgain.current = true;
      return;
    }
    syncing.current = true;
    try {
      do {
        syncAgain.current = false;
        await runSync();
      } while (syncAgain.current);
    } finally {
      syncing.current = false;
      await refresh();
    }
  }, [runSync, refresh]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const store = deps?.store ?? new LocalStore(await openAppDb());
        storeRef.current = store;
        const loaded = await loadPack(store, deps?.fetchFn);
        const deviceId = await ensureDeviceId(store);
        deviceRef.current = deviceId;
        const hint = await store.get<AccountHint>(HINT_KEY);
        hintRef.current = hint;
        if (hint) {
          // This device was signed in: the cookie renews the session. Offline, the learner keeps working signed in.
          setAuth({ status: 'account', email: hint.email, accountId: hint.accountId });
          await refreshAccount();
        } else {
          tokenRef.current = (await getProfile(store))?.token;
          if (!tokenRef.current) {
            const p = await ensureProfile(store, api, deviceId).catch(() => undefined);
            if (p?.deviceId) deviceRef.current = p.deviceId;
            tokenRef.current = p?.token;
          }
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
    // A lesson finished while offline, or before the server knew, goes up as soon as it can.
    if (Object.values(learnerRef.current.lessons).some((p) => p.completedAt && !p.completionSynced))
      void syncNowRef.current();
  }, []);
  updateLearnerRef.current = updateLearner;
  syncNowRef.current = syncNow;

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

  /** Forgets this learner on this device and starts a fresh guest. Nothing on the server is touched. */
  const wipeLocal = useCallback(
    async (includeUnsynced: boolean) => {
      const store = storeRef.current;
      if (!store) return;
      sessionEpoch.current += 1;
      await store.clearPersonal({ includeUnsynced });
      accountRef.current = undefined;
      hintRef.current = undefined;
      tokenRef.current = undefined;
      learnerRef.current = emptyLearner();
      setLearner(learnerRef.current);
      setServer(undefined);
      setAuth({ status: 'guest' });
      setDeviceIssue(undefined);
      deviceRef.current = await ensureDeviceId(store);
      await refresh();
      void syncNow();
    },
    [refresh, syncNow],
  );

  const signedIn = useCallback(
    async (session: AccountSession, note: () => Promise<MergeNote>) => {
      sessionEpoch.current += 1;
      activate(session);
      const hint: AccountHint = { accountId: session.accountId, email: session.email };
      await storeRef.current?.set(HINT_KEY, hint);
      hintRef.current = hint;
      const result = await note();
      await syncNow();
      return result;
    },
    [activate, syncNow],
  );

  const signIn = useCallback(
    async (email: string, password: string) => {
      const store = storeRef.current;
      const deviceId = deviceRef.current;
      if (!store || !deviceId) throw new Error('App is not ready');
      const address = email.trim().toLowerCase();
      // Another learner's unsynced work is on this device: it must be signed out (and so cleared) first, never merged.
      if (hintRef.current && hintRef.current.email !== address)
        throw new ApiError(409, 'Another account was signed in on this device', 'other_account');
      const guest = hintRef.current
        ? undefined
        : await guestProof(store, api, deviceId).catch(() => undefined);
      const session = toSession(await api.login(address, password));
      return signedIn(session, () =>
        attachDevice(store, api, deviceId, {
          guestAlreadyLinked: false,
          ...(guest ? { guestToken: guest.token } : {}),
        }),
      );
    },
    [api, signedIn],
  );

  const register = useCallback(
    async (email: string, password: string) => {
      const store = storeRef.current;
      const deviceId = deviceRef.current;
      if (!store || !deviceId) throw new Error('App is not ready');
      const address = email.trim().toLowerCase();
      const guest = hintRef.current
        ? undefined
        : await guestProof(store, api, deviceId).catch(() => undefined);
      let linked = !!guest;
      let response;
      try {
        response = await api.register(address, password, guest?.token);
      } catch (error) {
        // The guest credential was not accepted: create the account anyway rather than lose the sign-up.
        if (!(guest && error instanceof ApiError && error.status === 401)) throw error;
        linked = false;
        response = await api.register(address, password);
      }
      return signedIn(toSession(response), async () => {
        const note = await attachDevice(store, api, deviceId, { guestAlreadyLinked: linked });
        return !linked && guest ? 'not_attached' : note;
      });
    },
    [api, signedIn],
  );

  const relinkDevice = useCallback(async () => {
    const store = storeRef.current;
    if (!store || !hintRef.current) throw new Error('Sign in first');
    const id = crypto.randomUUID();
    // The account's own session registers the new device; nothing about the unlinked one is reused or revived.
    await api.registerDevice(id, deviceRef.current);
    await store.restampUnsynced(id);
    deviceRef.current = id;
    setDeviceIssue(undefined);
    await refresh();
    await syncNow();
  }, [api, refresh, syncNow]);

  const signOut = useCallback(async () => {
    // Never discard answers the server has not accepted: signing out waits until they are saved.
    if ((await storeRef.current?.unsynced(1))?.length)
      throw new Error('Answers that have not synced would be lost');
    await api.logout().catch(() => undefined);
    await wipeLocal(false);
  }, [api, wipeLocal]);

  const deleteAccount = useCallback(
    async (password: string) => {
      await api.deleteAccount(password);
      await wipeLocal(true);
    },
    [api, wipeLocal],
  );

  const local = useMemo(() => (pack ? localProgress(pack, evidence) : new Map()), [pack, evidence]);
  const pending = evidence.filter((e) => e.synced === 0).length;
  const value: AppState = {
    auth,
    api,
    signIn,
    register,
    signOut,
    deviceIssue,
    relinkDevice,
    deleteAccount,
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
