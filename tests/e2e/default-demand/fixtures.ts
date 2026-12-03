import { execFileSync } from 'node:child_process';
import { test as base } from '../src/base-test.js';
import {
  DD_RUN_ID,
  startDefaultDemandStack,
  type DefaultDemandStack,
} from '../src/local/default-demand-stack.js';
import { REPO_ROOT } from '../src/local/synth.js';

/** `pnpm --filter @simtj/web build:test` with the local E2E client id baked in (Session_Hook build). */
function buildWebTestBuild(): void {
  execFileSync('pnpm', ['--filter', '@simtj/web', 'build:test'], {
    cwd: REPO_ROOT,
    stdio: 'pipe',
    env: { ...process.env, SIMTJ_E2E_CLIENT_ID: 'e2elocalclient' },
  });
}

export const test = base.extend<object, { dd: DefaultDemandStack }>({
  dd: [
    // eslint-disable-next-line no-empty-pattern
    async ({}, use) => {
      buildWebTestBuild();
      const dd = await startDefaultDemandStack();
      try {
        await use(dd);
      } finally {
        await dd.stop();
      }
    },
    { scope: 'worker', timeout: 15 * 60 * 1000 },
  ],
});
export { expect } from '../src/base-test.js';
export const RUN_ID = DD_RUN_ID;
