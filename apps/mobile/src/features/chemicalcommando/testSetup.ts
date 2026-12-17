export function registerMock(key: string, value: unknown): Map<string, unknown> {
  const mocks = new Map<string, unknown>()
  mocks.set(key, value)
  return mocks
}

export function resetMocks(mocks: Map<string, unknown>): void {
  mocks.clear()
}
