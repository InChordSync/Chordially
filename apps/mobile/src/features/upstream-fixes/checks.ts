export interface CheckResult {
  name: string
  passed: boolean
}

export function allPassed(results: readonly CheckResult[]): boolean {
  return results.every((result) => result.passed)
}

export function failedNames(results: readonly CheckResult[]): string[] {
  return results.filter((result) => !result.passed).map((result) => result.name)
}
