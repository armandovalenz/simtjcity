// DemandPointer, DemandOdInputs and PerClassCounts (synthetic-demand gap X-01).
// Fixture coverage lives in `fixtures.test.ts`; this file pins the status
// couplings, the field-order of reported issues, the vehicle-class closure and
// the item-size bound a DynamoDB pointer must fit.

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { BOUNDS } from '../constants/bounds.js';
import { ERROR_CODES } from '../errors/codes.js';
import { canonicalJson } from '../canonical-json.js';
import {
  demandOdInputsArbitrary,
  demandPointerArbitrary,
  perClassCountsArbitrary,
} from '../testing/arbitraries.js';
import { parseContract } from '../validate.js';
import { VEHICLE_CLASSES } from './vehicle-class.js';

const SHA = `sha256:${'a'.repeat(64)}`;
const READY: Record<string, unknown> = {
  schemaVersion: '1.0.0',
  demandRevisionId: 'demand-001',
  projectId: 'prj-001',
  networkRevisionId: 'net-001',
  zoneSetRevisionId: 'zones-001',
  demandBuildId: 'dbuild-001',
  inputFingerprint: SHA,
  status: 'READY',
  synthetic: true,
  dataLabel: 'SYNTHETIC_DEMAND',
  correlationId: '0b6f1c3e-6a4e-4d2b-9f1a-2c3d4e5f6a7b',
  createdAt: '2026-01-02T03:04:05.000Z',
  manifestS3Key: 'projects/prj-001/demand/demand-001/manifest.json',
  manifestChecksum: SHA,
};

/** The READY document minus its manifest fields, as a FAILED pointer needs. */
function withoutManifest(): Record<string, unknown> {
  const copy = { ...READY };
  delete copy['manifestS3Key'];
  delete copy['manifestChecksum'];
  return copy;
}

function issues(name: 'DemandPointer' | 'DemandOdInputs' | 'PerClassCounts', value: unknown) {
  const result = parseContract(name, value);
  if (result.ok) return [];
  return result.issues.fieldErrors.map((fe) => [fe.path, fe.code]);
}

describe('DemandPointer (X-01)', () => {
  it('accepts a READY pointer with its manifest', () => {
    expect(parseContract('DemandPointer', READY).ok).toBe(true);
  });

  it('accepts a FAILED pointer carrying only a code', () => {
    const failed = {
      ...withoutManifest(),
      status: 'FAILED',
      failure: { code: 'DEMAND_PERSIST_FAILED' },
    };
    expect(parseContract('DemandPointer', failed).ok).toBe(true);
  });

  it('reports each broken coupling at its own path (sorted by path)', () => {
    expect(issues('DemandPointer', { ...READY, status: 'FAILED' })).toEqual([
      ['/failure', 'INVARIANT_VIOLATED'],
      ['/manifestChecksum', 'INVARIANT_VIOLATED'],
      ['/manifestS3Key', 'INVARIANT_VIOLATED'],
    ]);
  });

  it('rejects a pointer that does not say synthetic', () => {
    expect(issues('DemandPointer', { ...READY, synthetic: false })).toEqual([
      ['/synthetic', 'INVALID_ENUM'],
    ]);
  });

  it('a maximal pointer plus its index keys fits MAX_METADATA_ITEM_BYTES', () => {
    const id = 'x'.repeat(47);
    const maximal = {
      ...READY,
      demandRevisionId: `demand-${id}`,
      projectId: `prj-${id}`,
      networkRevisionId: `net-${id}`,
      zoneSetRevisionId: `zones-${id}`,
      demandBuildId: `dbuild-${id}`,
      schemaVersion: `1.0.${'9'.repeat(BOUNDS.MAX_VERSION_STRING_LENGTH - 4)}`,
      manifestS3Key: 'k'.repeat(BOUNDS.MAX_S3_KEY_LENGTH),
    };
    expect(parseContract('DemandPointer', maximal).ok).toBe(true);
    // PK, SK, GSI1PK, GSI1SK and ProjectItemsPK, each generously sized.
    const stored = { ...maximal, PK: 'p'.repeat(128), SK: 's'.repeat(128), GSI1PK: 'g'.repeat(256) };
    const bytes = Buffer.byteLength(canonicalJson(stored), 'utf8');
    expect(bytes).toBeLessThan(BOUNDS.MAX_METADATA_ITEM_BYTES);
  });

  it('Property: Validates X-01 — generated pointers parse and keep the status coupling', () => {
    fc.assert(
      fc.property(demandPointerArbitrary, (pointer) => {
        expect(parseContract('DemandPointer', pointer).ok).toBe(true);
        const flipped = { ...pointer, status: pointer.status === 'READY' ? 'FAILED' : 'READY' };
        expect(parseContract('DemandPointer', flipped).ok).toBe(false);
      }),
    );
  });
});

describe('DemandOdInputs (X-01)', () => {
  it('Property: Validates X-01 — generated documents parse; a bus cell never does', () => {
    fc.assert(
      fc.property(demandOdInputsArbitrary, (doc) => {
        expect(parseContract('DemandOdInputs', doc).ok).toBe(true);
        const cell = {
          originZoneId: 'a',
          destinationZoneId: 'b',
          vehicleClass: 'bus',
          vehiclesPerHour: 1,
        };
        const bus = { ...doc, odMatrix: [cell, ...doc.odMatrix] };
        expect(issues('DemandOdInputs', bus)).toContainEqual([
          '/odMatrix/0/vehicleClass',
          'OD_BUS_NOT_ALLOWED',
        ]);
      }),
    );
  });
});

describe('PerClassCounts (X-01)', () => {
  it('has exactly one key per VehicleClass and never bus', () => {
    expect(VEHICLE_CLASSES).not.toContain('bus');
    fc.assert(
      fc.property(perClassCountsArbitrary, (counts) => {
        expect(Object.keys(counts).sort()).toEqual([...VEHICLE_CLASSES].sort());
        expect(parseContract('PerClassCounts', counts).ok).toBe(true);
        expect(parseContract('PerClassCounts', { ...counts, bus: 0 }).ok).toBe(false);
        const missing: Record<string, number> = { ...counts };
        delete missing['passenger'];
        expect(parseContract('PerClassCounts', missing).ok).toBe(false);
      }),
    );
  });

  it('every ErrorCode is a legal DemandPointer.failure.code', () => {
    for (const code of ERROR_CODES) {
      const failed = { ...withoutManifest(), status: 'FAILED', failure: { code } };
      expect(parseContract('DemandPointer', failed).ok).toBe(true);
    }
  });
});
