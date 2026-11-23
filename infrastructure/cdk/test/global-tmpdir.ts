// Vitest globalSetup: `new App()` without `outdir` makes a `cdk.out*` directory
// under os.tmpdir() that nothing removes. Point TMPDIR at one run-scoped
// directory (inherited by the test workers) and delete it after the run.
//
// Also turns off asset staging for every `App` (via `CDK_CONTEXT_JSON`, which the
// App reads, merged with any context the test passes). Staging copies every
// Lambda dist (about 250 MB per synthesized app with built code) into that app's
// own `cdk.out`; the full suite creates several hundred apps and filled the CI
// runner disk. Templates are unaffected: the asset hash is fingerprinted from the
// source either way, and no test reads the staged copy.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export default function setup(): () => void {
  const original = process.env['TMPDIR'];
  const root = mkdtempSync(join(tmpdir(), 'simtj-cdk-tests-'));
  process.env['TMPDIR'] = root;
  const originalContext = process.env['CDK_CONTEXT_JSON'];
  const context = originalContext === undefined ? {} : (JSON.parse(originalContext) as object);
  process.env['CDK_CONTEXT_JSON'] = JSON.stringify({
    ...context,
    'aws:cdk:disable-asset-staging': true,
  });
  return () => {
    if (originalContext === undefined) delete process.env['CDK_CONTEXT_JSON'];
    else process.env['CDK_CONTEXT_JSON'] = originalContext;
    if (original === undefined) delete process.env['TMPDIR'];
    else process.env['TMPDIR'] = original;
    rmSync(root, { recursive: true, force: true });
  };
}
