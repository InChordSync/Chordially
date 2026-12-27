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
import type { Catalog, MyCommerce } from './lib/api';
import { loadCatalog, ownedSubjects, saveReceipts } from './lib/commerce';
import { varial } from './lib/wallet';
import type { WalletProvider } from './lib/wallet';
import { DEVICE_REFUSALS, LocalStore, openAppDb } from './lib/db';
import type { LocalEvidence } from './lib/db';
import { loadKeys, loadPack } from './lib/pack';
import { configuredSubjects, learnerKeyFor, SUBJECT_KEY, summarise } from './lib/subjects';
import type { SubjectEntry, SubjectSummary } from './lib/subjects';
import type { LoadedPack } from './lib/pack';
import { localProgress } from './lib/progress';
import type { LocalProgress } from './lib/progress';
import { emptyLearner, normaliseLearner } from './lib/learner';
import type { LearnerState } from './lib/learner';
import { ensureDeviceId, ensureProfile, getProfile, withDeviceIdentity } from './lib/session';
import { ApiError } from './lib/api';
import { attachDevice, claimDevice, finishClaim, HINT_KEY, toSession } from './lib/account';
import type { AccountHint, AccountSession, MergeNote } from './lib/account';
import { syncOutbox } from './lib/sync';
import type { SyncOutcome } from './lib/sync';
import { DEFAULT_RETRY, RETRYABLE_OUTCOMES, retryDelay } from '@chordially/offline-sync';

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

/**
 * Where saving answers to the server stands. Answers are never shown as verified until the server has accepted them; this
 * only explains why some are still waiting.
 */
export interface SyncStatus {
  phase: 'idle' | 'syncing' | 'retrying' | 'stalled';
  /** When the next automatic attempt is due (ms since epoch), while retrying. */
  nextRetryAt?: number;
  /** When the server last accepted a sync from this device (ms since epoch). */
  lastSyncedAt?: number;
  /** Why the last attempt stopped, when it did not finish. */
  lastOutcome?: SyncOutcome;
}

/** Shown when this device could not save something locally (storage full, blocked or unavailable). */
export const STORAGE_FAILED =
  'This device could not save your work: its storage is full or unavailable. Free up some space, then try again.';

/** Whether this learner may use a subject: it is free, their account bought it, or they still have to. */
export type SubjectAccess = 'free' | 'owned' | 'locked';

export interface CommerceState {
  catalog?: Catalog;
  /** The signed-in account's wallet and purchases, as last read from the server. */
  mine?: MyCommerce;
  owned: ReadonlySet<string>;
}

export interface AppState {
  auth: AuthState;
  commerce: CommerceState;
  wallet: WalletProvider;
  accessOf(subjectId: string): SubjectAccess;
  /** Reads prices, the wallet and purchases again, and opens what is now owned. */
  refreshCommerce(): Promise<void>;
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
  /** Answers the server refused to accept. They are kept on the device and never count as verified. */
  rejected: number;
  sync: SyncStatus;
  /** Set when a local save failed: the learner is told, and nothing is claimed as saved. */
  storageIssue: boolean;
  record(input: AnswerInput): Promise<AnswerOutcome>;
  syncNow(): Promise<void>;
  /** Resolves once every change to the learner's state has been written to this device. */
  flush(): Promise<void>;
  /** The subjects this app can open, with where the learner stands in each. The current one is always first-class. */
  subjects: SubjectSummary[];
  subjectId: string;
  /** The unit open now: a subject can hold several units, each with its own content and record. */
  unitId: string;
  /** True while another subject's content and record are being loaded. */
  switching: boolean;
  /** Opens another subject. Each subject keeps its own lessons, practice and papers; nothing is lost by leaving. */
  switchSubject(subjectId: string): Promise<void>;
  /** Opens one unit (of this or another subject). */
  switchUnit(unitId: string): Promise<void>;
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
  /** The subjects on offer. Defaults to the build's configuration. */
  subjects?: SubjectEntry[];
  /** Defaults to the Varial browser extension. */
  wallet?: WalletProvider;
}

/** A paid subject this learner has not bought, with no copy on this device that they may open. */
class SubjectLocked extends Error {}

type StartupStage = 'storage' | 'pack' | 'other';

/** Explains a failed start in the learner's terms, and never claims the lessons are available when they are not. */
export function startupMessage(stage: StartupStage, error: unknown, online: boolean): string {
  if (stage === 'storage')
    return 'This browser would not let Chordially save anything on this device (private browsing, or storage is turned off or full). Allow site data for Chordially, then try again.';
  if (stage === 'pack')
    return online
      ? 'The lessons could not be downloaded completely, so they are not available on this device yet. Try again in a moment.'
      : 'The lessons are not on this device yet. Connect to the internet once to download them; after that they work offline.';
  return error instanceof Error ? error.message : 'Could not start the app';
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
  const entries = useMemo(() => deps?.subjects ?? configuredSubjects(), [deps?.subjects]);
  const [subjectId, setSubjectId] = useState(entries[0]?.subjectId ?? '');
  const [unitId, setUnitId] = useState(entries[0]?.unitId ?? '');
  const [switching, setSwitching] = useState(false);
  const learnerKey = useRef('learner');
  /** The other subjects' packs and records, read from this device, for their cards and the switcher. */
  const [others, setOthers] = useState<
    Record<string, { pack?: LoadedPack; learner: LearnerState } | undefined>
  >({});
  const learnerRef = useRef<LearnerState>(emptyLearner());
  const [online, setOnline] = useState(typeof navigator === 'undefined' ? true : navigator.onLine);
  const storeRef = useRef<LocalStore | undefined>(undefined);
  const tokenRef = useRef<string | undefined>(undefined);
  const deviceRef = useRef<string | undefined>(undefined);
  const syncing = useRef(false);
  const syncAgain = useRef(false);
  const [sync, setSync] = useState<SyncStatus>({ phase: 'idle' });
  const [storageIssue, setStorageIssue] = useState(false);
  const retryAttempt = useRef(0);
  // Set once the app is unmounted. A sync still running then finishes its saving, but updates no state and starts no retry.
  const disposed = useRef(false);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const writes = useRef<Promise<void>>(Promise.resolve());
  const updateLearnerRef = useRef<(change: (current: LearnerState) => LearnerState) => void>(
    () => undefined,
  );
  const syncNowRef = useRef<() => Promise<void>>(() => Promise.resolve());
  const accountRef = useRef<AccountSession | undefined>(undefined);
  const hintRef = useRef<AccountHint | undefined>(undefined);
  const [auth, setAuth] = useState<AuthState>({ status: 'guest' });
  const [deviceIssue, setDeviceIssue] = useState<'unlinked' | undefined>(undefined);
  const api = useMemo(() => new ApiClient(() => tokenRef.current, deps?.fetchFn), [deps?.fetchFn]);
  const [commerce, setCommerce] = useState<CommerceState>({ owned: new Set() });
  const commerceRef = useRef<CommerceState>(commerce);
  /** Content requests carry the account's token, which is what proves a purchase. Free content ignores it. */
  const contentFetch = useCallback<typeof fetch>(
    (input, init) => {
      const token = accountRef.current?.token;
      return (deps?.fetchFn ?? fetch)(input, {
        ...init,
        ...(token ? { headers: { authorization: `Bearer ${token}` } } : {}),
      });
    },
    [deps?.fetchFn],
  );

  const accessOf = useCallback((subjectId: string): SubjectAccess => {
    const { catalog, owned } = commerceRef.current;
    if (owned.has(subjectId)) return 'owned';
    const listed = catalog?.subjects.find((s) => s.subjectId === subjectId);
    return listed?.accessMode === 'paid' ? 'locked' : 'free';
  }, []);

  /** The pack of a unit this learner may open now. */
  const openPack = useCallback(
    async (store: LocalStore, entry: SubjectEntry): Promise<LoadedPack> => {
      const loaded = await loadPack(store, contentFetch, entry).catch((e: unknown) => {
        if (accessOf(entry.subjectId) === 'locked') throw new SubjectLocked(entry.subjectId);
        throw e;
      });
      // A copy downloaded under a purchase belongs to its buyer, not to whoever else uses this device.
      if (loaded.restricted && accessOf(entry.subjectId) === 'locked')
        throw new SubjectLocked(entry.subjectId);
      return loaded;
    },
    [contentFetch, accessOf],
  );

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
    if (!storeRef.current || disposed.current) return;
    const all = await storeRef.current.allEvidence();
    if (!disposed.current) setEvidence(all);
  }, []);

  /** Prices from the server or the last copy; ownership from signed receipts, so it holds offline. */
  const readCommerceOnce = useCallback(async () => {
    const store = storeRef.current;
    if (!store) return;
    const catalog = await loadCatalog(store, api);
    const accountId = hintRef.current?.accountId;
    let mine: MyCommerce | undefined;
    if (accountId && accountRef.current) {
      mine = await api.myCommerce().catch(() => undefined);
      if (mine && Array.isArray(mine.entitlements)) await saveReceipts(store, accountId, mine);
      else mine = undefined;
    }
    const owned = accountId ? await ownedSubjects(store, accountId) : new Set<string>();
    commerceRef.current = { ...(catalog ? { catalog } : {}), ...(mine ? { mine } : {}), owned };
    setCommerce(commerceRef.current);
    // Answers set aside while a subject was locked go up now that the account owns something.
    if (mine && owned.size) await store.requeueLocked();
  }, [api]);

  // One read at a time, in the order asked for: an older answer arriving late must not replace a newer one and put a
  // just-linked wallet or a just-bought subject back to how it was.
  const commerceReads = useRef<Promise<unknown>>(Promise.resolve());
  const readCommerce = useCallback(() => {
    const next = commerceReads.current.then(readCommerceOnce, readCommerceOnce);
    commerceReads.current = next.catch(() => undefined);
    return next;
  }, [readCommerceOnce]);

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
      if (!changed || disposed.current) return;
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

  const runSync = useCallback(async (): Promise<SyncOutcome | undefined> => {
    const store = storeRef.current;
    const deviceId = deviceRef.current;
    if (!store || !deviceId) return undefined;
    if (hintRef.current) {
      // Signed in: renew the short-lived token from the cookie when there is none or it is about to end.
      const session = accountRef.current;
      if (!session || Date.parse(session.expiresAt) - Date.now() < 60_000) {
        const renewed = await refreshAccount();
        if (renewed !== 'ok') return renewed === 'offline' ? 'offline' : 'unauthorised';
      }
      await finishClaim(store, api);
    } else {
      const profile = await ensureProfile(store, api, deviceId).catch(() => undefined);
      // Signed in while this waited (here or in another tab): the account's session decides from now on.
      if (hintRef.current) return 'offline';
      if (profile?.deviceId) deviceRef.current = profile.deviceId;
      tokenRef.current = profile?.token;
      if (!profile) return 'offline';
    }
    // Keys that were missing or stale at start are fetched again as soon as the device is back online.
    if (!keysRef.current && packRef.current) {
      const k = await loadKeys(store, api, packRef.current);
      keysRef.current = k.keys;
      if (!disposed.current) {
        setKeys(k.keys);
        setKeysStale(k.stale);
      }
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
    if (!disposed.current)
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
      outcome === 'server_error' ||
      outcome === 'unauthorised' ||
      outcome === 'rate_limited' ||
      outcome === 'device_refused'
    )
      return outcome;
    await reconcileLessons();
    const progress = await api.progress().catch(() => undefined);
    if (!disposed.current) setServer(progress);
    return outcome;
  }, [api, refreshAccount, reconcileLessons]);

  const syncNow = useCallback(async () => {
    if (!storeRef.current || !deviceRef.current || disposed.current) return;
    // A request that arrives mid-sync (an answer, a completed lesson) is not dropped: the sync runs once more.
    if (syncing.current) {
      syncAgain.current = true;
      return;
    }
    syncing.current = true;
    clearTimeout(retryTimer.current);
    retryTimer.current = undefined;
    setSync((s) => ({ ...s, phase: 'syncing', nextRetryAt: undefined }));
    let outcome: SyncOutcome | undefined;
    try {
      do {
        syncAgain.current = false;
        outcome = await runSync().catch(() => 'offline' as const);
      } while (syncAgain.current);
    } finally {
      syncing.current = false;
      await refresh();
    }
    if (disposed.current) return;
    if (outcome && RETRYABLE_OUTCOMES.includes(outcome)) {
      // A temporary failure is tried again on its own, further apart each time, and gives up after a bounded number of
      // tries until something changes (the device reconnects, the learner answers again or taps Sync now).
      retryAttempt.current += 1;
      const wait = retryDelay(retryAttempt.current, DEFAULT_RETRY);
      if (wait === null) {
        setSync((s) => ({ ...s, phase: 'stalled', lastOutcome: outcome }));
      } else {
        retryTimer.current = setTimeout(() => void syncNowRef.current(), wait);
        setSync((s) => ({
          ...s,
          phase: 'retrying',
          nextRetryAt: Date.now() + wait,
          lastOutcome: outcome,
        }));
      }
    } else if (outcome === 'synced' || outcome === 'nothing') {
      retryAttempt.current = 0;
      setSync({ phase: 'idle', lastSyncedAt: Date.now() });
    } else {
      // Needs the learner (signed out elsewhere, device unlinked) or there was nothing to do yet: no automatic retry.
      retryAttempt.current = 0;
      setSync((s) => ({ ...s, phase: 'idle', nextRetryAt: undefined, lastOutcome: outcome }));
    }
  }, [runSync, refresh]);

  useEffect(() => {
    disposed.current = false;
    return () => {
      disposed.current = true;
      clearTimeout(retryTimer.current);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    let stage: StartupStage = 'other';
    (async () => {
      try {
        stage = 'storage';
        const store = deps?.store ?? new LocalStore(await openAppDb());
        storeRef.current = store;
        stage = 'pack';
        const saved = await store.get<string>(SUBJECT_KEY);
        stage = 'other';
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
        await readCommerce();
        stage = 'pack';
        const preferred =
          entries.find((e) => e.unitId === saved) ??
          entries.find((e) => e.subjectId === saved) ??
          entries[0];
        if (!preferred) throw new Error('No subject is configured');
        // Start where the learner was. If that subject has to be bought, start in one that is open to them.
        let entry = preferred;
        let loaded: LoadedPack | undefined;
        for (const candidate of [preferred, ...entries.filter((e) => e !== preferred)]) {
          try {
            loaded = await openPack(store, candidate);
            entry = candidate;
            break;
          } catch (e) {
            if (!(e instanceof SubjectLocked)) throw e;
          }
        }
        stage = 'other';
        learnerKey.current = learnerKeyFor(entry);
        setSubjectId(entry.subjectId);
        setUnitId(entry.unitId);
        const k = loaded ? await loadKeys(store, api, loaded) : { keys: null, stale: false };
        if (cancelled) return;
        packRef.current = loaded;
        keysRef.current = k.keys;
        learnerRef.current = normaliseLearner(await store.get(learnerKey.current));
        setLearner(learnerRef.current);
        setPack(loaded);
        setKeys(k.keys);
        setKeysStale(k.stale);
        await refresh();
        setStatus('ready');
        void syncNow();
        // Ask the browser not to evict saved answers and content under storage pressure. Refusal is not an error.
        void navigator.storage?.persist?.().catch(() => undefined);
      } catch (e) {
        if (!cancelled) {
          setError(startupMessage(stage, e, navigator.onLine));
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
      // Reconnecting is a fresh start for the retry schedule.
      retryAttempt.current = 0;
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
    const snapshot = learnerRef.current;
    const store = storeRef.current;
    const key = learnerKey.current;
    // Writes are chained so they land in order, and a failed one is reported instead of silently dropped.
    writes.current = writes.current.then(() =>
      store?.set(key, snapshot).then(
        () => setStorageIssue(false),
        () => setStorageIssue(true),
      ),
    );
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
        const seq = await store.nextSeq().catch(() => {
          setStorageIssue(true);
          throw new Error(STORAGE_FAILED);
        });
        await store
          .addEvidence({
            evidenceId,
            deviceId,
            deviceSeq: seq,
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
          })
          .catch(() => {
            // Nothing was saved, so nothing is shown as answered: the learner can try the same answer again.
            setStorageIssue(true);
            throw new Error(STORAGE_FAILED);
          });
        setStorageIssue(false);
        await refresh();
        void syncNow();
        return { ...marked, key, evidenceId };
      }
      return { ...marked, key };
    },
    [keys, pack, refresh, syncNow],
  );

  const refreshCommerceRef = useRef<() => Promise<void>>(() => Promise.resolve());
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
      setOthers({});
      setAuth({ status: 'guest' });
      setDeviceIssue(undefined);
      deviceRef.current = await ensureDeviceId(store);
      await refresh();
      await refreshCommerceRef.current();
    },
    [refresh],
  );

  /** The app is this account's from here on. Run inside the device claim, before the device is attached. */
  const enter = useCallback(
    async (session: AccountSession) => {
      sessionEpoch.current += 1;
      activate(session);
      const hint: AccountHint = { accountId: session.accountId, email: session.email };
      await storeRef.current?.set(HINT_KEY, hint);
      hintRef.current = hint;
    },
    [activate],
  );
  /** What follows a claim: outside it, because syncing may need the identity queue itself. */
  const afterSignIn = useCallback(async () => {
    await refreshCommerceRef.current();
    await syncNow();
  }, [syncNow]);

  const signIn = useCallback(
    async (email: string, password: string) => {
      const store = storeRef.current;
      if (!store || !deviceRef.current) throw new Error('App is not ready');
      const address = email.trim().toLowerCase();
      // Another learner's unsynced work is on this device: it must be signed out (and so cleared) first, never merged.
      const note = await claimDevice(store, api, address, async ({ deviceId, guest }) => {
        deviceRef.current = deviceId;
        await enter(toSession(await api.login(address, password)));
        // Signed in now, whatever happens to the connection: what could not be attached is finished by the next sync.
        return attachDevice(store, api, deviceId, {
          guestAlreadyLinked: false,
          ...(guest ? { guestToken: guest.token } : {}),
        }).catch(() => 'nothing_to_merge' as const);
      });
      await afterSignIn();
      return note;
    },
    [api, enter, afterSignIn],
  );

  const register = useCallback(
    async (email: string, password: string) => {
      const store = storeRef.current;
      if (!store || !deviceRef.current) throw new Error('App is not ready');
      const address = email.trim().toLowerCase();
      const note = await claimDevice(store, api, address, async ({ deviceId, guest }) => {
        deviceRef.current = deviceId;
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
        await enter(toSession(response));
        const merged = await attachDevice(store, api, deviceId, {
          guestAlreadyLinked: linked,
        }).catch(() => 'nothing_to_merge' as const);
        return !linked && guest ? 'not_attached' : merged;
      });
      await afterSignIn();
      return note;
    },
    [api, enter, afterSignIn],
  );

  const relinkDevice = useCallback(async () => {
    const store = storeRef.current;
    if (!store || !hintRef.current) throw new Error('Sign in first');
    const unlinked = deviceRef.current;
    // Under the identity queue, so two requests (two taps, two tabs) end with one new device, not two.
    await withDeviceIdentity(store, async () => {
      const current = await ensureDeviceId(store);
      if (current !== unlinked) {
        deviceRef.current = current;
        return;
      }
      const id = crypto.randomUUID();
      // The account's own session registers the new device; nothing about the unlinked one is reused or revived.
      await api.registerDevice(id, unlinked);
      await store.restampUnsynced(id);
      deviceRef.current = id;
    });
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

  const switchUnitRef = useRef<(id: string) => Promise<void>>(() => Promise.resolve());
  /** After signing in or out, or buying: never leave open what this learner may not use, and open what they now may. */
  const refreshCommerce = useCallback(async () => {
    const store = storeRef.current;
    if (!store) return;
    await readCommerce();
    const open = packRef.current;
    if (open) {
      if (!open.restricted || accessOf(open.manifest.subjectId) !== 'locked') return void syncNow();
      packRef.current = undefined;
      keysRef.current = null;
      setPack(undefined);
      setKeys(null);
    }
    for (const e of entries) {
      try {
        await switchUnitRef.current(e.unitId);
        break;
      } catch {
        // Locked or not downloadable: try the next one.
      }
    }
    void syncNow();
  }, [readCommerce, accessOf, entries, syncNow]);

  /** Reads the other subjects from this device (and downloads a pack that was never fetched), best effort. */
  const loadOthers = useCallback(
    async (except: string) => {
      const store = storeRef.current;
      if (!store) return;
      const next: Record<string, { pack?: LoadedPack; learner: LearnerState } | undefined> = {};
      for (const e of entries) {
        if (e.unitId === except) continue;
        const learnerOf = normaliseLearner(
          await store.get(learnerKeyFor(e)).catch(() => undefined),
        );
        const loaded = await openPack(store, e).catch(() => undefined);
        next[e.unitId] = { ...(loaded ? { pack: loaded } : {}), learner: learnerOf };
      }
      setOthers(next);
    },
    [entries, openPack],
  );
  useEffect(() => {
    if (status === 'ready' && entries.length > 1) void loadOthers(unitId);
  }, [status, unitId, entries.length, loadOthers, commerce.owned]);

  const switchUnit = useCallback(
    async (id: string) => {
      const entry = entries.find((e) => e.unitId === id);
      const store = storeRef.current;
      if (!entry || !store || (id === unitId && packRef.current)) return;
      setSwitching(true);
      try {
        // What the learner did here is on the device before anything else is read.
        await writes.current;
        const next = await openPack(store, entry);
        const k = await loadKeys(store, api, next);
        const record = normaliseLearner(await store.get(learnerKeyFor(entry)));
        // The subject being left is shown at once, from what is already in memory.
        const leaving = {
          ...(packRef.current ? { pack: packRef.current } : {}),
          learner: learnerRef.current,
        };
        setOthers((o) => ({ ...o, [unitId]: leaving }));
        learnerKey.current = learnerKeyFor(entry);
        packRef.current = next;
        keysRef.current = k.keys;
        learnerRef.current = record;
        setPack(next);
        setKeys(k.keys);
        setKeysStale(k.stale);
        setLearner(record);
        setSubjectId(entry.subjectId);
        setUnitId(entry.unitId);
        await store.set(SUBJECT_KEY, entry.unitId);
      } finally {
        setSwitching(false);
      }
    },
    [entries, unitId, openPack, api],
  );
  /** Opens a subject at its first unit, or stays where it is when a unit of that subject is already open. */
  const switchSubject = useCallback(
    async (id: string) => {
      if (id === subjectId && packRef.current) return;
      const entry = entries.find((e) => e.subjectId === id);
      if (entry) await switchUnit(entry.unitId);
    },
    [entries, subjectId, switchUnit],
  );

  switchUnitRef.current = switchUnit;
  refreshCommerceRef.current = refreshCommerce;

  const local = useMemo(() => (pack ? localProgress(pack, evidence) : new Map()), [pack, evidence]);
  const summaries = useMemo(
    () =>
      entries.map((e) =>
        e.unitId === unitId && pack
          ? summarise(e, pack, learner, evidence, server, true)
          : summarise(
              e,
              others[e.unitId]?.pack,
              others[e.unitId]?.learner ?? emptyLearner(),
              evidence,
              undefined,
              false,
            ),
      ),
    [entries, unitId, pack, learner, evidence, server, others],
  );
  // A subject with no copy here (not downloaded, or still to be bought) is named from the catalogue.
  const subjects = useMemo(
    () =>
      summaries.map((s) => {
        const listed = commerce.catalog?.subjects.find((c) => c.subjectId === s.subjectId);
        const title = listed?.units.find((u) => u.unitId === s.unitId)?.title;
        return s.name || !listed
          ? s
          : { ...s, name: listed.name, ...(title ? { unitTitle: title } : {}) };
      }),
    [summaries, commerce.catalog],
  );
  const pending = evidence.filter((e) => e.synced === 0).length;
  // Answers refused only because of their device are adopted by the current identity and sent again, so not counted here.
  const rejected = evidence.filter(
    (e) => e.synced === 1 && e.rejectedReason && !DEVICE_REFUSALS.includes(e.rejectedReason),
  ).length;
  const flush = useCallback(() => writes.current, []);
  const value: AppState = {
    auth,
    commerce,
    wallet: deps?.wallet ?? varial,
    accessOf,
    refreshCommerce,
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
    rejected,
    sync,
    storageIssue,
    record,
    syncNow,
    flush,
    subjects,
    subjectId,
    unitId,
    switching,
    switchSubject,
    switchUnit,
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
