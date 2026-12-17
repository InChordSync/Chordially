export const ADDRESSED_ISSUES: readonly number[] = [1583,1584,1585,1586]

export function coversIssue(number: number): boolean {
  return ADDRESSED_ISSUES.includes(number)
}

export function issueCount(): number {
  return ADDRESSED_ISSUES.length
}
