export const ADDRESSED_ISSUES: readonly number[] = [1575,1576,1577,1578]

export function coversIssue(number: number): boolean {
  return ADDRESSED_ISSUES.includes(number)
}

export function issueCount(): number {
  return ADDRESSED_ISSUES.length
}
