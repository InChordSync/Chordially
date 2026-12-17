/**
 * Helpers for working with arrays under `noUncheckedIndexedAccess`.
 *
 * Indexed access now returns `T | undefined`, so callers can use these
 * instead of non-null assertions such as `result.assets[0]!`.
 */
export function firstOrUndefined<T>(items: readonly T[]): T | undefined {
  return items[0]
}

export function requireFirst<T>(items: readonly T[], message: string): T {
  const value = items[0]
  if (value === undefined) {
    throw new Error(message)
  }
  return value
}

export function requireAt<T>(items: readonly T[], index: number, message: string): T {
  const value = items[index]
  if (value === undefined) {
    throw new Error(message)
  }
  return value
}
