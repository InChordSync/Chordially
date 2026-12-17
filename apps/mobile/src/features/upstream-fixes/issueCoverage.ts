export const ADDRESSED_ISSUES: readonly number[] = [1547,1548,1549,1550]

export function coversIssue(number: number): boolean {
  return ADDRESSED_ISSUES.includes(number)
}

export function issueCount(): number {
  return ADDRESSED_ISSUES.length
}
