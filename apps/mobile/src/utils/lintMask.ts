/**
 * Small lint sanity helpers shared by the mobile app and its CI checks.
 */

export type LintSeverity = 'error' | 'warning' | 'off'

export interface LintRuleState {
  [ruleName: string]: LintSeverity
}

export function enabledRules(state: LintRuleState): string[] {
  return Object.keys(state).filter((name) => state[name] !== 'off')
}

export function hasErrors(state: LintRuleState): boolean {
  return Object.values(state).includes('error')
}

export function formatRuleSummary(state: LintRuleState): string {
  const enabled = enabledRules(state)
  return hasErrors(state)
    ? `${enabled.length} enabled rule(s), including errors`
    : `${enabled.length} enabled rule(s)`
}
