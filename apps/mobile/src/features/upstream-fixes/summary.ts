import { failedNames } from './checks'
import type { CheckResult } from './checks'

export function summarize(results: readonly CheckResult[]): string {
  const failed = failedNames(results)
  if (failed.length === 0) return `All ${results.length} checks passed`
  return `Failed checks: ${failed.join(', ')}`
}
