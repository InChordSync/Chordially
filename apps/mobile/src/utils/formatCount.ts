type CompactFormatter = { format(value: number): string }

const UNITS: ReadonlyArray<readonly [number, string]> = [
  [1e9, "B"],
  [1e6, "M"],
  [1e3, "K"],
]

let compactFormatter: CompactFormatter | null | undefined

/** `Intl` compact notation, or `null` on engines (older Hermes) that lack it. */
function getCompactFormatter(): CompactFormatter | null {
  if (compactFormatter !== undefined) return compactFormatter
  try {
    const formatter = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 })
    // Engines without support silently ignore `notation` and print "1,500".
    compactFormatter = formatter.format(1500) === "1.5K" ? formatter : null
  } catch {
    compactFormatter = null
  }
  return compactFormatter
}

function fallbackCompact(value: number): string {
  for (let i = 0; i < UNITS.length; i += 1) {
    const [size, suffix] = UNITS[i]!
    if (value < size) continue
    const scaled = Math.round((value / size) * 10) / 10
    // 999_999 rounds to 1000K: move up a unit instead.
    if (scaled >= 1000 && i > 0) return `1${UNITS[i - 1]![1]}`
    return `${Number.isInteger(scaled) ? scaled : scaled.toFixed(1)}${suffix}`
  }
  return String(value)
}

/** 0, 1, 999, 1K, 12.3K, 1M. Negative and non-finite values count as 0. */
export function formatCount(count: number): string {
  const value = Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0
  if (value < 1000) return String(value)
  const compact = getCompactFormatter()
  return compact ? compact.format(value) : fallbackCompact(value)
}

export function followerLabel(count: number): string {
  return `${formatCount(count)} ${count === 1 ? "follower" : "followers"}`
}

/** Test-only: forget the cached formatter so the fallback path can be exercised. */
export function __resetFormatterCache(): void {
  compactFormatter = undefined
}
