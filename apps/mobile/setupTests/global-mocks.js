/**
 * Global mocks for tests
 * Mocks React Native modules that aren't automatically mocked by Jest/Expo
 */
jest.mock('react-native', () => {
  const mock = requireActual('react-native');
  return {
    ...mock,
    // Add any additional mocks here
  }
})
