// Test support: contract fixtures read from `@simtj/contracts` (shared, never copied).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CONTRACT_FIXTURES_DIR } from '@simtj/contracts/testing';

function readFixture(...parts: string[]): unknown {
  return JSON.parse(readFileSync(join(CONTRACT_FIXTURES_DIR, ...parts), 'utf8'));
}

/** The committed RunResultsView fixture with two signal chunks and an inputSummary. */
export function runResultsViewFixtureForTest(): unknown {
  return readFixture('valid', 'run-results-view', 'unversioned', 'succeeded-signals.json');
}

/** The committed NetworkGeometry fixture with a signalized and a dead-end junction. */
export function networkGeometryFixtureForTest(): unknown {
  return readFixture('valid', 'network-geometry', '1.0.0', 'signalized-junction.json');
}
