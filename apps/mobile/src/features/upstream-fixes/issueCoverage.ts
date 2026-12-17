export const ADDRESSED_ISSUES: readonly number[] = [1587,1588,1589,1590]

export function coversIssue(number: number): boolean {
  return ADDRESSED_ISSUES.includes(number)
}

export function issueCount(): number {
  return ADDRESSED_ISSUES.length
}
