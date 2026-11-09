// Vitest globalSetup: `new App()` without `outdir` makes a `cdk.out*` directory
// under os.tmpdir() that nothing removes. Point TMPDIR at one run-scoped
// directory (inherited by the test workers) and delete it after the run.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export default function setup(): () => void {
  const original = process.env['TMPDIR'];
  const root = mkdtempSync(join(tmpdir(), 'simtj-cdk-tests-'));
  process.env['TMPDIR'] = root;
  return () => {
    if (original === undefined) delete process.env['TMPDIR'];
    else process.env['TMPDIR'] = original;
    rmSync(root, { recursive: true, force: true });
  };
}
