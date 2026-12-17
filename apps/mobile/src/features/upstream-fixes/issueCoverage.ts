export const ADDRESSED_ISSUES: readonly number[] = [1555,1556,1557,1558]

export function coversIssue(number: number): boolean {
  return ADDRESSED_ISSUES.includes(number)
}

export function issueCount(): number {
  return ADDRESSED_ISSUES.length
}
