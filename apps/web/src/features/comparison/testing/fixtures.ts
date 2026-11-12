// Test-only fixture readers. The contract fixtures and the service's G4 responses are committed
// JSON. Paths are found from the workspace root, because `import.meta.url` cannot be turned into
// a path inside the jsdom environment.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parseContract, type ComparisonResult, type ContractName } from '@simtj/contracts';

function workspaceRoot(): string {
  let dir = resolve(process.cwd());
  for (;;) {
    if (existsSync(join(dir, 'pnpm-workspace.yaml'))) return dir;
    const up = dirname(dir);
    if (up === dir) throw new Error('workspace root not found');
    dir = up;
  }
}

export const readJson = (...parts: string[]): unknown =>
  JSON.parse(readFileSync(join(workspaceRoot(), ...parts), 'utf8')) as unknown;

export function parsed<N extends ContractName>(name: N, value: unknown) {
  const result = parseContract(name, value);
  if (!result.ok) throw new Error(`fixture is not a valid ${name}`);
  return result.value;
}

const CONTRACT_FIXTURES = ['packages', 'contracts', 'fixtures', 'valid'] as const;

export const contractFixture = (dir: string, file: string): unknown =>
  readJson(...CONTRACT_FIXTURES, dir, '1.0.0', file);

/** The comparable pair of the contracts fixtures (two metrics, one candidate). */
export const comparableFixture = (): ComparisonResult =>
  parsed('ComparisonResult', contractFixture('comparison-result', 'comparable-street-change.json'));

export const incomparableDemandFixture = (): ComparisonResult =>
  parsed('ComparisonResult', contractFixture('comparison-result', 'incomparable-demand.json'));

export const outOfRangeFixture = (): ComparisonResult =>
  parsed(
    'ComparisonResult',
    contractFixture('comparison-result', 'delta-percent-out-of-range.json'),
  );

/** The service's committed G4 responses (`services/comparison/fixtures/responses`). */
export const g4Response = (
  name: 'comparable-201.json' | 'incomparable-seed-201.json',
): ComparisonResult =>
  parsed('ComparisonResult', readJson('services', 'comparison', 'fixtures', 'responses', name));

export const versionFixture = (file: string): unknown => contractFixture('scenario-version', file);

/** An `EvaluationRequestView` fixture from `packages/contracts/fixtures/evaluation/valid`. */
export const evaluationViewFixture = (
  file: string,
  retarget?: { comparisonId: string; baselineRunId: string; candidateRunId: string },
) => {
  const raw = JSON.stringify(
    readJson('packages', 'contracts', 'fixtures', 'evaluation', 'valid', file),
  );
  const text =
    retarget === undefined
      ? raw
      : raw
          .replaceAll('cmp-001', retarget.comparisonId)
          .replaceAll('run-001', retarget.baselineRunId)
          .replaceAll('run-002', retarget.candidateRunId);
  return parsed('EvaluationRequestView', JSON.parse(text) as unknown);
};
