export const ADDRESSED_ISSUES: readonly number[] = [1623,1624,1625,1626]

export function coversIssue(number: number): boolean {
  return ADDRESSED_ISSUES.includes(number)
}

export function issueCount(): number {
  return ADDRESSED_ISSUES.length
}
