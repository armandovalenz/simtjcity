import * as contracts from '@simtj/contracts';
import * as contractsTesting from '@simtj/contracts/testing';
import { describe, expect, it } from 'vitest';

/**
 * Prerequisite check: every contract name Playback_Core relies on must exist.
 * A missing name fails here by design, naming its gap ID, instead of being
 * replaced by an unlabelled local copy (tasks.md 1.1).
 */
const RUNTIME_NAMES = [
  'parseContract',
  'authorize',
  'ROLES',
  'PERMISSION_MATRIX',
  'RENDERED_VEHICLE_TYPES',
  'VEHICLE_CLASSES',
  'VTYPE_DEFAULTS',
  'TRANSIT_BUS_LENGTH_METERS',
  'DEFAULT_TRAJECTORY_SAMPLE_SECONDS',
  'MAX_FRAMES_PER_TRAJECTORY_CHUNK',
  'MAX_VEHICLES_PER_TRAJECTORY_CHUNK',
  'MAX_TELEMETRY_VEHICLES_PER_PART',
  'MAX_TELEMETRY_PARTS',
  'ID_PATTERNS',
  'SIMULATED',
  'SYNTHETIC_DEMAND',
  'TrajectoryChunkSchema',
  'ResultManifestSchema',
  'RunSchema',
  'RunStatusSchema',
  'TelemetrySampleSchema',
] as const;

/**
 * Shared arbitraries the spec asks `contracts-agent` for (tasks.md, "Requests to
 * other owners", A-16/X-07). Playback_Core ships clearly labelled local
 * stand-ins in `src/testing/` until these exist; this test keeps the gap visible.
 */
const REQUESTED_ARBITRARIES = [
  'trajectoryChunkArbitrary',
  'telemetrySampleArbitrary',
  'bboxWgs84Arbitrary',
] as const;

describe('contract prerequisites', () => {
  for (const name of RUNTIME_NAMES) {
    it(`@simtj/contracts exports ${name}`, () => {
      expect(name in contracts, `missing @simtj/contracts export ${name} (A-16, X-07)`).toBe(true);
    });
  }
  it('registers TrajectoryChunk, ResultManifest, Run and TelemetrySample contracts', () => {
    for (const name of ['TrajectoryChunk', 'ResultManifest', 'Run', 'TelemetrySample']) {
      expect(() => contracts.parseContract(name as never, {})).not.toThrow();
    }
  });
  for (const name of REQUESTED_ARBITRARIES) {
    it(`@simtj/contracts/testing exports ${name} (gap A-16/X-07; fails by design until contracts-agent adds it)`, () => {
      expect(name in contractsTesting, `missing @simtj/contracts/testing export ${name}`).toBe(
        true,
      );
    });
  }
});
