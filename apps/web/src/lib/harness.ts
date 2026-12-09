/**
 * The test-harness route is a development and verification tool, not a learner feature. It is on in dev and test
 * builds, and in a production build only when VITE_ENABLE_HARNESS=true is set at build time.
 */
export const harnessEnabled = (): boolean =>
  import.meta.env.DEV || import.meta.env['VITE_ENABLE_HARNESS'] === 'true';
