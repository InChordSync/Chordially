export const ADDRESSED_ISSUES: readonly number[] = [1571,1572,1573,1574]

export function coversIssue(number: number): boolean {
  return ADDRESSED_ISSUES.includes(number)
}

export function issueCount(): number {
  return ADDRESSED_ISSUES.length
}
