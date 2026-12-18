import {
  SECURE_KEY_NAMESPACE,
  __resetForTests,
  clearSecureStore,
  deleteSecureItem,
  getSecureItem,
  setSecureItem,
  setSecureStorageBackend,
  type SecureStorageBackend,
} from "../src/lib/secure-storage"

beforeEach(() => {
  __resetForTests()
})

describe("secure-storage", () => {
  it("returns null for a missing key", async () => {
    expect(await getSecureItem("auth.accessToken")).toBeNull()
  })

  it("sets, gets and deletes a value", async () => {
    await setSecureItem("auth.accessToken", "abc")
    expect(await getSecureItem("auth.accessToken")).toBe("abc")
    await deleteSecureItem("auth.accessToken")
    expect(await getSecureItem("auth.accessToken")).toBeNull()
  })

  it("does not leak values between tests (reset helper)", async () => {
    expect(await getSecureItem("auth.refreshToken")).toBeNull()
    await setSecureItem("auth.refreshToken", "leaky")
  })

  it("clears every app secret", async () => {
    await setSecureItem("auth.accessToken", "a")
    await setSecureItem("auth.refreshToken", "b")
    await clearSecureStore()
    expect(await getSecureItem("auth.accessToken")).toBeNull()
    expect(await getSecureItem("auth.refreshToken")).toBeNull()
  })

  it("prefixes keys with the app namespace and only clears that namespace", async () => {
    const calls: string[] = []
    const backend: SecureStorageBackend = {
      get: async () => null,
      set: async (key) => void calls.push(key),
      remove: async () => {},
      clear: async (prefix) => void calls.push(`clear:${prefix}`),
    }
    setSecureStorageBackend(backend)
    await setSecureItem("auth.deviceId", "d")
    await clearSecureStore()
    expect(calls).toEqual([`${SECURE_KEY_NAMESPACE}auth.deviceId`, `clear:${SECURE_KEY_NAMESPACE}`])
  })

  it("warns once in development that the store is an in-memory stub", async () => {
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {})
    await setSecureItem("auth.accessToken", "a")
    await getSecureItem("auth.accessToken")
    expect(warn).toHaveBeenCalledTimes(1)
    warn.mockRestore()
  })

  it("documents that the default backend is not persistent", async () => {
    await setSecureItem("auth.accessToken", "before-restart")
    let afterRestart: string | null = "unset"
    await jest.isolateModulesAsync(async () => {
      const fresh = await import("../src/lib/secure-storage")
      afterRestart = await fresh.getSecureItem("auth.accessToken")
    })
    // A restart is simulated by loading the module again. When a persistent
    // backend replaces the stub this expectation must change deliberately.
    expect(afterRestart).toBeNull()
  })
})
