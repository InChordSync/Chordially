export const ADDRESSED_ISSUES: readonly number[] = [1563,1564,1565,1566]

export function coversIssue(number: number): boolean {
  return ADDRESSED_ISSUES.includes(number)
}

export function issueCount(): number {
  return ADDRESSED_ISSUES.length
}
