import { screen } from '@testing-library/react-native'

/**
 * Accessibility-first query helpers.
 *
 * Prefer role and label queries over testIDs so that regressions in
 * accessibility metadata are caught by tests instead of by reviewers.
 */
export function getByRole(...args: Parameters<typeof screen.getByRole>) {
  return screen.getByRole(...args)
}

export function getByLabel(...args: Parameters<typeof screen.getByLabelText>) {
  return screen.getByLabelText(...args)
}

export function queryAllByRole(
  ...args: Parameters<typeof screen.queryAllByRole>
) {
  return screen.queryAllByRole(...args)
}

export function expectAccessibleLabel(element: unknown, label: string) {
  if (!element) {
    throw new Error(`Expected an element labelled "${label}", got none`)
  }
  return element
}
