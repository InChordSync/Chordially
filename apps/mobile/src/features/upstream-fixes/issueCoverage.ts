export const ADDRESSED_ISSUES: readonly number[] = [1551,1552,1553,1554]

export function coversIssue(number: number): boolean {
  return ADDRESSED_ISSUES.includes(number)
}

export function issueCount(): number {
  return ADDRESSED_ISSUES.length
}
