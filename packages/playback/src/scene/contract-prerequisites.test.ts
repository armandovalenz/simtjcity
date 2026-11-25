// Prerequisite test (task 7.1): every contract name the scene core needs must exist. A missing name
// fails here naming its request ID (X-02) instead of being replaced by a local copy.
import * as contracts from '@simtj/contracts';
import * as contractsTesting from '@simtj/contracts/testing';
import { describe, expect, it } from 'vitest';
import { runResultsViewFixtureForTest } from '../testing/scene-fixtures.js';

const RUNTIME_NAMES = [
  'SignalStateChunkSchema',
  'SIGNAL_CHUNK_SECONDS',
  'MAX_SIGNAL_CHANGES_PER_CHUNK',
  'MAX_SIGNAL_CHUNK_BYTES',
  'CONNECTION_STATES',
  'MAX_NETWORK_GEOMETRY_BYTES',
  'NetworkGeometrySchema',
  'signalStateChunkKey',
  'parseContract',
] as const;

describe('3d-sumo-scene contract prerequisites', () => {
  it('finds every contract name, reporting X-02 for a missing one', () => {
    const missing = RUNTIME_NAMES.filter((n) => !(n in contracts)).map((n) => `X-02: ${n}`);
    expect(missing).toEqual([]);
  });

  it('registers the NetworkGeometry and SignalStateChunk contracts', () => {
    expect(Object.keys(contracts.CONTRACTS)).toEqual(
      expect.arrayContaining(['NetworkGeometry', 'SignalStateChunk']),
    );
  });

  it('finds the shared arbitraries', () => {
    for (const n of ['signalStateChunkArbitrary', 'networkGeometryArbitrary']) {
      expect(n in contractsTesting, `X-02: ${n}`).toBe(true);
    }
  });

  it('parses a manifest fixture that carries signalStateKeys and inputSummary', () => {
    const view = runResultsViewFixtureForTest();
    const parsed = contracts.parseContract('RunResultsView', view);
    expect(parsed.ok, 'X-02: ResultManifest.signalStateKeys').toBe(true);
    if (parsed.ok) {
      expect(parsed.value.manifest.signalStateKeys?.length).toBe(2);
      expect(parsed.value.manifest.inputSummary?.transitRouteCount).toBe(2);
    }
  });
});
