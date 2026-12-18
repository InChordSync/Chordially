/**
 * Secure storage facade.
 *
 * WARNING: the default backend is an in-memory stub. Nothing is persisted
 * across app restarts and nothing is encrypted. Do not assume tokens stored
 * here survive a relaunch. Replace it with a Keychain/Keystore backed
 * implementation (for example expo-secure-store) via
 * `setSecureStorageBackend` before relying on persistence.
 */

/** Every secret the app may store. Add new keys here, never inline strings. */
export const SECURE_KEYS = ["auth.accessToken", "auth.refreshToken", "auth.deviceId"] as const

export type SecureKey = (typeof SECURE_KEYS)[number]

/** Prefix applied to every stored key so app secrets are separable from anything else. */
export const SECURE_KEY_NAMESPACE = "chordially."

export interface SecureStorageBackend {
  get(key: string): Promise<string | null>
  set(key: string, value: string): Promise<void>
  remove(key: string): Promise<void>
  /** Removes every key that starts with `prefix`. */
  clear(prefix: string): Promise<void>
}

export function createInMemoryBackend(): SecureStorageBackend {
  const store = new Map<string, string>()
  return {
    async get(key) {
      return store.get(key) ?? null
    },
    async set(key, value) {
      store.set(key, value)
    },
    async remove(key) {
      store.delete(key)
    },
    async clear(prefix) {
      for (const key of Array.from(store.keys())) {
        if (key.startsWith(prefix)) store.delete(key)
      }
    },
  }
}

let backend: SecureStorageBackend = createInMemoryBackend()
let warned = false

function warnIfStub() {
  if (warned || backend !== defaultBackend) return
  warned = true
  if (typeof __DEV__ !== "undefined" && __DEV__) {
    console.warn(
      "[secure-storage] Using the in-memory stub: values are not encrypted and are lost on restart."
    )
  }
}

let defaultBackend = backend

const namespaced = (key: SecureKey) => `${SECURE_KEY_NAMESPACE}${key}`

/** Swap in a real implementation. Existing in-memory values are not migrated. */
export function setSecureStorageBackend(next: SecureStorageBackend): void {
  backend = next
}

export async function setSecureItem(key: SecureKey, value: string): Promise<void> {
  warnIfStub()
  await backend.set(namespaced(key), value)
}

export async function getSecureItem(key: SecureKey): Promise<string | null> {
  warnIfStub()
  return backend.get(namespaced(key))
}

export async function deleteSecureItem(key: SecureKey): Promise<void> {
  warnIfStub()
  await backend.remove(namespaced(key))
}

/** Wipes every app secret. Call this from the sign-out flow. */
export async function clearSecureStore(): Promise<void> {
  await backend.clear(SECURE_KEY_NAMESPACE)
}

/** Test-only: restores the empty in-memory backend and re-arms the warning. */
export function __resetForTests(): void {
  defaultBackend = createInMemoryBackend()
  backend = defaultBackend
  warned = false
}
