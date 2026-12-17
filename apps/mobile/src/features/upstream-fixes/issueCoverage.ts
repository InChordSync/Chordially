export const ADDRESSED_ISSUES: readonly number[] = [1579,1580,1581,1582]

export function coversIssue(number: number): boolean {
  return ADDRESSED_ISSUES.includes(number)
}

export function issueCount(): number {
  return ADDRESSED_ISSUES.length
}
