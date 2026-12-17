export const ADDRESSED_ISSUES: readonly number[] = [1599,1600,1601,1602]

export function coversIssue(number: number): boolean {
  return ADDRESSED_ISSUES.includes(number)
}

export function issueCount(): number {
  return ADDRESSED_ISSUES.length
}
