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
import { StaffApi } from '../lib/api';
import type { EnrolResponse, Me } from '../lib/api';
import { memorySessionStore } from '../lib/session';
import type { SessionStore } from '../lib/session';

export type AuthState =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'anonymous' }
  | { status: 'authenticated'; me: Me };

export interface Auth {
  state: AuthState;
  api: StaffApi;
  /** True when a previously valid session was ended by the server (expiry, revocation, lockout). */
  sessionEnded: boolean;
  signIn(email: string, password: string): Promise<Me>;
  beginEnrolment(): Promise<EnrolResponse>;
  confirmEnrolment(code: string): Promise<void>;
  verifyMfa(code: string): Promise<void>;
  signOut(): Promise<void>;
  retry(): void;
}

const AuthContext = createContext<Auth | null>(null);

export interface AuthProviderProps {
  children: ReactNode;
  store?: SessionStore;
  fetchFn?: typeof fetch;
  base?: string;
}

export function AuthProvider({ children, store, fetchFn, base }: AuthProviderProps) {
  const sessions = useMemo(() => store ?? memorySessionStore(), [store]);
  const [state, setState] = useState<AuthState>({ status: 'loading' });
  const [sessionEnded, setSessionEnded] = useState(false);
  const wasAuthed = useRef(false);

  const api = useMemo(
    () =>
      new StaffApi({
        getToken: () => sessions.read()?.token,
        fetchFn,
        base,
        onUnauthorized: () => {
          sessions.clear();
          if (wasAuthed.current) setSessionEnded(true);
          wasAuthed.current = false;
          setState({ status: 'anonymous' });
        },
      }),
    [sessions, fetchFn, base],
  );

  const load = useCallback(async () => {
    if (!sessions.read()) {
      // A reload or a new tab has no token in memory. The HttpOnly cookie from the last sign-in, if the session is
      // still alive, brings it back; without one the person simply signs in.
      setState({ status: 'loading' });
      try {
        const res = await api.resume();
        sessions.write({ token: res.sessionToken, expiresAt: res.expiresAt });
      } catch (e) {
        const status = (e as { status?: number }).status;
        return setState(status === undefined ? { status: 'error' } : { status: 'anonymous' });
      }
    }
    setState({ status: 'loading' });
    try {
      const me = await api.me();
      wasAuthed.current = true;
      setState({ status: 'authenticated', me });
    } catch (e) {
      // A 401 has already cleared the session through onUnauthorized; anything else is a transport problem.
      const status = (e as { status?: number }).status;
      if (status !== 401) setState({ status: 'error' });
    }
  }, [api, sessions]);

  useEffect(() => {
    void load();
  }, [load]);

  const auth = useMemo<Auth>(
    () => ({
      state,
      api,
      sessionEnded,
      async signIn(email, password) {
        const res = await api.login(email, password);
        sessions.write({ token: res.sessionToken, expiresAt: res.expiresAt });
        setSessionEnded(false);
        const me = await api.me();
        wasAuthed.current = true;
        setState({ status: 'authenticated', me });
        return me;
      },
      beginEnrolment: () => api.beginEnrolment(),
      async confirmEnrolment(code) {
        await api.confirmEnrolment(code);
        const me = await api.me();
        setState({ status: 'authenticated', me });
      },
      async verifyMfa(code) {
        await api.verifyMfa(code);
        const me = await api.me();
        setState({ status: 'authenticated', me });
      },
      async signOut() {
        try {
          await api.logout();
        } catch {
          /* the local session is dropped either way */
        }
        sessions.clear();
        wasAuthed.current = false;
        setState({ status: 'anonymous' });
      },
      retry: () => void load(),
    }),
    [state, api, sessionEnded, sessions, load],
  );

  return <AuthContext.Provider value={auth}>{children}</AuthContext.Provider>;
}

export function useAuth(): Auth {
  const a = useContext(AuthContext);
  if (!a) throw new Error('useAuth must be used inside AuthProvider');
  return a;
}

export const mfaStage = (me: Me) =>
  me.mfaVerified ? 'verified' : me.mfaEnrolled ? 'verify_required' : 'enrol_required';
