export const ADDRESSED_ISSUES: readonly number[] = [1567,1568,1569,1570]

export function coversIssue(number: number): boolean {
  return ADDRESSED_ISSUES.includes(number)
}

export function issueCount(): number {
  return ADDRESSED_ISSUES.length
}
