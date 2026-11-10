// Regenerates fixtures/outputs/<case>/ with the Python runner's Fake_Engine (task 19.6):
//   node scripts/generate-output-fixtures.mjs
// Needs `uv` and the pinned SUMO wheel (netconvert and duarouter still run; only the
// simulation step is faked). The output is LABELLED FAKE: `sumoVersion` ends in `-fake`, and
// the finalizer accepts it only with `allowFakeEngine: true`. Not run in CI.
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const OUT = fileURLToPath(new URL('../fixtures/outputs/', import.meta.url));

const CASES = [{ name: 'baseline-fake', patchSet: 'EMPTY', seed: 42, duration: 120 }];

function run(args, env = {}) {
  const result = spawnSync('uv', ['run', 'python', '-m', 'simtj_runner.cli', ...args], {
    cwd: ROOT,
    env: { ...process.env, ...env },
    encoding: 'utf8',
  });
  if (result.status !== 0)
    throw new Error(`runner exited ${String(result.status)}: ${result.stderr}`);
}

mkdirSync(OUT, { recursive: true });
const work = mkdtempSync(join(tmpdir(), 'simtj-fixtures-'));
try {
  for (const c of CASES) {
    const inputs = join(work, c.name, 'inputs');
    const outputs = join(work, c.name, 'outputs');
    run([
      'build-inputs',
      '--fixture',
      'fixtures/zona-rio',
      '--patch-set',
      c.patchSet,
      '--seed',
      String(c.seed),
      '--duration',
      String(c.duration),
      '--out',
      inputs,
    ]);
    run(['local', '--inputs', inputs, '--out', outputs, '--engine', 'fake'], {
      SIMTJ_ALLOW_FAKE_ENGINE: '1',
    });
    const target = join(OUT, c.name);
    rmSync(target, { recursive: true, force: true });
    mkdirSync(target, { recursive: true });
    // Only the run-input manifest of the inputs is kept: the finalizer reads nothing else.
    for (const entry of readdirSync(inputs)) {
      if (entry === 'local-run.json') cpSync(join(inputs, entry), join(target, entry));
    }
    cpSync(join(inputs, 'projects'), join(target, 'projects'), {
      recursive: true,
      filter: (src) =>
        !src.includes('/areas/') && !src.includes('/demand/') && !src.includes('/scenarios/'),
    });
    cpSync(outputs, target, { recursive: true, filter: (src) => !src.includes('/.work') });
  }
  writeFileSync(
    join(OUT, 'README.md'),
    [
      '# Run output fixtures (LABELLED FAKE)',
      '',
      'Small valid output sets written by the Python runner with `--engine fake`. The manifest',
      '`sumoVersion` ends in `-fake`: nothing here came from a SUMO simulation. They exist so the',
      'TypeScript `verifyRunOutputs` is tested against what the Python writer really emits',
      '(`src/finalize/output-fixtures.test.ts`). Regenerate with',
      '`node scripts/generate-output-fixtures.mjs` (needs `uv`).',
      '',
    ].join('\n'),
  );
} finally {
  rmSync(work, { recursive: true, force: true });
}
console.log(`wrote ${String(CASES.length)} output fixture(s) to ${OUT}`);
