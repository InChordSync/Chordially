export const ADDRESSED_ISSUES: readonly number[] = [1543,1544,1545,1546]

export function coversIssue(number: number): boolean {
  return ADDRESSED_ISSUES.includes(number)
}

export function issueCount(): number {
  return ADDRESSED_ISSUES.length
}
