// Runs the real bundle script, then imports every produced dist/<name>/index.mjs in a
// child Node process. An init-time crash (e.g. "Dynamic require of node:https is not
// supported" from a CJS dependency in an ESM bundle) fails the test.
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('..', import.meta.url));
const componentIds = JSON.parse(
  readFileSync(new URL('../scripts/function-map.json', import.meta.url), 'utf8'),
) as string[];

// Dummy values only; no AWS call is made at import time.
const DUMMY_ENV = {
  AWS_REGION: 'us-west-2',
  AWS_DEFAULT_REGION: 'us-west-2',
  AWS_ACCESS_KEY_ID: 'dummy',
  AWS_SECRET_ACCESS_KEY: 'dummy',
  PROJECTS_TABLE_NAME: 'dummy-projects',
  PROJECTS_TABLE: 'dummy-projects',
  ARTIFACT_BUCKET_NAME: 'dummy-bucket',
  ARTIFACT_BUCKET: 'dummy-bucket',
  USER_POOL_ID: 'us-west-2_dummy',
};

describe('bundled handlers import cleanly in Node', () => {
  beforeAll(() => {
    execFileSync(process.execPath, ['scripts/bundle.mjs'], { cwd: root, stdio: 'pipe' });
  }, 120_000);

  it.each(componentIds)('%s loads and exports handler', (id) => {
    const url = new URL(`../dist/${id}/index.mjs`, import.meta.url).href;
    const script = `const m = await import(${JSON.stringify(url)}); if (typeof m.handler !== 'function') { console.error('no handler export'); process.exit(3); }`;
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
      env: { PATH: process.env.PATH ?? '', ...DUMMY_ENV },
      encoding: 'utf8',
      timeout: 60_000,
    });
    expect(result.stderr, result.stderr).not.toMatch(/Dynamic require/);
    expect({ status: result.status, stderr: result.stderr }).toEqual({ status: 0, stderr: '' });
  });
});
