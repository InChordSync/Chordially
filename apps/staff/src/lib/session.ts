/**
 * The staff session token (the API's bearer token) is held in memory only. The approved architecture keeps staff
 * access tokens out of any storage an injected script could copy from (SAD 7.7 and 18). A reload or a new tab
 * resumes the session through the API's HttpOnly cookie (POST /v1/staff/session/resume), which a script cannot read;
 * if that is gone, expired or refused, the person signs in again.
 */
export interface StoredSession {
  token: string;
  expiresAt: string;
}

export interface SessionStore {
  read(): StoredSession | null;
  write(s: StoredSession): void;
  clear(): void;
}

export function memorySessionStore(initial: StoredSession | null = null): SessionStore {
  let v = initial;
  return {
    read() {
      // A token already past its expiry is never sent; the server remains the authority.
      if (v && Date.parse(v.expiresAt) <= Date.now()) v = null;
      return v;
    },
    write: (s) => void (v = s),
    clear: () => void (v = null),
  };
}
