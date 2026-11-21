// Scene fixtures for the web tests (test use only): the committed contract fixtures, read through
// `@simtj/contracts/testing`, never copied.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
/** `packages/contracts/fixtures`, read-only (the contracts testing entry cannot resolve its own URL here). */
const CONTRACT_FIXTURES_DIR = join(
  here,
  '..',
  '..',
  '..',
  '..',
  '..',
  '..',
  'packages',
  'contracts',
  'fixtures',
);

export function contractFixture(...parts: string[]): unknown {
  return JSON.parse(readFileSync(join(CONTRACT_FIXTURES_DIR, ...parts), 'utf8'));
}

export const NETWORK_GEOMETRY_FIXTURE_PATH = [
  'valid',
  'network-geometry',
  '1.0.0',
  'signalized-junction.json',
] as const;

/** The signalized-junction NetworkGeometry of the contracts fixtures, as raw bytes. */
export function networkGeometryBytes(over: Record<string, unknown> = {}): ArrayBuffer {
  const doc = {
    ...(contractFixture(...NETWORK_GEOMETRY_FIXTURE_PATH) as Record<string, unknown>),
    ...over,
  };
  const buf = Buffer.from(JSON.stringify(doc), 'utf8');
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
}

/** The committed RunResultsView with two signal chunks and `inputSummary.transitRouteCount` 2. */
export function signalResultsViewFixture(): Record<string, unknown> {
  return contractFixture(
    'valid',
    'run-results-view',
    'unversioned',
    'succeeded-signals.json',
  ) as Record<string, unknown>;
}
