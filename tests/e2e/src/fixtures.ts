// Every spec imports `test` and `expect` from here, so the shared fixtures apply to all tests.
// The base test pre-seeds the guided-tour "seen" flag (src/base-test.ts).
import { test as base, expect } from './base-test.js';

export const test = base.extend<{ mode: undefined }>({
  // 1.8: in an unapproved Cloud_Mode run every test skips, so zero Cloud_Mode tests pass.
  mode: [
    async (_fixtures, use, testInfo) => {
      testInfo.skip(process.env['SIMTJ_E2E_RUN_KIND'] === 'skip-cloud', 'CLOUD_MODE_NOT_APPROVED');
      await use(undefined);
    },
    { auto: true },
  ],
});
export { expect };
