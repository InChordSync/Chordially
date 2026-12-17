export interface TestScripts {
  test: string
  testCi: string
  testWatch: string
  coverage: string
}

export function defaultTestScripts(): TestScripts {
  return {
    test: 'jest',
    testCi: 'jest --ci --runInBand',
    testWatch: 'jest --watch',
    coverage: 'jest --coverage',
  }
}
