export const ADDRESSED_ISSUES: readonly number[] = [1591,1592,1593,1594]

export function coversIssue(number: number): boolean {
  return ADDRESSED_ISSUES.includes(number)
}

export function issueCount(): number {
  return ADDRESSED_ISSUES.length
}
