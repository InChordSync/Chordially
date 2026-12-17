export const ADDRESSED_ISSUES: readonly number[] = [1595,1596,1597,1598]

export function coversIssue(number: number): boolean {
  return ADDRESSED_ISSUES.includes(number)
}

export function issueCount(): number {
  return ADDRESSED_ISSUES.length
}
