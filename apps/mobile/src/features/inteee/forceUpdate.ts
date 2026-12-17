export interface VersionCheck {
  current: string
  minimum: string
}

export function parseVersion(value: string): number[] {
  return value.split('.').map((part) => Number(part) || 0)
}

export function needsUpdate(check: VersionCheck): boolean {
  const current = parseVersion(check.current)
  const minimum = parseVersion(check.minimum)
  for (let i = 0; i < Math.max(current.length, minimum.length); i += 1) {
    const a = current[i] ?? 0
    const b = minimum[i] ?? 0
    if (a !== b) return a < b
  }
  return false
}
