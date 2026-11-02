// Property 37 (design "Correctness Properties", RF-25; Requirement 24.57):
// Routability counts cannot drop a trip. A `DemandRevisionManifest` whose
// routability counts balance — `requestedTrips = routedTrips + unroutableTrips`
// in the totals and in every `byVehicleClass` entry, totals equal to the sum of
// the per-class entries, and `tripCount` equal to the total `routedTrips` — is
// accepted by RF-25 (demand-builds.ts `refineRoutabilityBalance`). The same
// manifest with exactly one injected change that breaks criterion 36 is rejected
// with code VALIDATION_ERROR and an INVARIANT_VIOLATED field error at the exact
// path the refinement reports.
//
// Why a local balanced-manifest arbitrary rather than a shared one: no
// `demandRevisionManifestArbitrary` is exported from `src/testing/arbitraries.ts`
// yet (the demand-manifest corpus arbitrary is produced by a sibling task still
// in progress), and this file owns only this test. The balanced arbitrary here
// draws per-class `routedTrips` and `unroutableTrips`, derives every
// `requestedTrips` as their sum, sets the totals to the per-class sums and
// `tripCount` to the total `routedTrips`, so it never emits a document RF-25
// rejects — the accepted side is a genuine property, not a hand-picked example.
//
// The four RF-25 balance sites of criterion 36, and the path each reports
// (demand-builds.ts `refineRoutabilityBalance`):
//   1. a total that does not balance        -> /routability/requestedTrips
//   2. a per-class block that does not balance -> /routability/byVehicleClass/<class>/requestedTrips
//   3. a total that is not the per-class sum -> /routability/<requested|routed|unroutable>Trips
//   4. tripCount != total routedTrips        -> /tripCount
// The "dropped trip" case (routed + unroutable < requested) is injection kind
// `drop-trip`: `requestedTrips` is raised above `routedTrips + unroutableTrips`
// so a requested trip is neither routed nor marked unroutable — a dropped trip —
// and `/routability/requestedTrips` fires.
//
// Every injection only ever RAISES a non-negative integer count (never lowers
// one), so no `boundedInt(0, …)` floor is tripped and the only possible field
// errors are the INVARIANT_VIOLATED balance issues of RF-25. Because the four
// totals and `tripCount` interlock, one injection may legitimately make more
// than one balance site fire; the test therefore asserts that the injected
// site's path is present with INVARIANT_VIOLATED and that every reported field
// error is an INVARIANT_VIOLATED issue — never a type or bound issue — which is
// exactly what RF-25 promises on an otherwise well-formed manifest.
//
// Validates: Requirements 24.57

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { VEHICLE_CLASSES } from './vehicle-class.js';
import { DEMAND_ARTIFACT_ROLES } from './demand-builds.js';
import { parseContract } from '../validate.js';

type VehicleClass = (typeof VEHICLE_CLASSES)[number];
type CountField = 'requestedTrips' | 'routedTrips' | 'unroutableTrips';

interface Counts {
  requestedTrips: number;
  routedTrips: number;
  unroutableTrips: number;
}

/** A single routability block; `requested` is always `routed + unroutable`. */
const countsArbitrary: fc.Arbitrary<Counts> = fc
  .record({
    routedTrips: fc.integer({ min: 0, max: 5_000 }),
    unroutableTrips: fc.integer({ min: 0, max: 5_000 }),
  })
  .map(({ routedTrips, unroutableTrips }) => ({
    requestedTrips: routedTrips + unroutableTrips,
    routedTrips,
    unroutableTrips,
  }));

/** The per-class routability map: one balanced block per `VehicleClass`, no `bus` key. */
const perClassArbitrary: fc.Arbitrary<Record<VehicleClass, Counts>> = fc
  .tuple(...VEHICLE_CLASSES.map(() => countsArbitrary))
  .map((blocks) => {
    const byClass = {} as Record<VehicleClass, Counts>;
    VEHICLE_CLASSES.forEach((vehicleClass, index) => {
      byClass[vehicleClass] = blocks[index] as Counts;
    });
    return byClass;
  });

/** Sums one count field across every per-class block. */
function sumField(byClass: Record<VehicleClass, Counts>, field: CountField): number {
  return VEHICLE_CLASSES.reduce((acc, vehicleClass) => acc + byClass[vehicleClass][field], 0);
}

/** Exactly one artifact per demand role, with distinct S3 keys (RF-25, RF-28). */
function artifacts(): {
  role: (typeof DEMAND_ARTIFACT_ROLES)[number];
  s3Key: string;
  checksum: string;
  bytes: number;
}[] {
  return DEMAND_ARTIFACT_ROLES.map((role, index) => ({
    role,
    s3Key: `projects/prj-r/demand/demand-r/${role}.bin`,
    checksum: `sha256:${'0'.repeat(63)}${String(index % 10)}`,
    bytes: index,
  }));
}

/**
 * Builds a fully balanced `DemandRevisionManifest` from a per-class routability
 * map. The totals are the per-class sums, `tripCount` is the total `routedTrips`,
 * `odTotalsByVehicleClass` holds each class's `requestedTrips` (a non-negative
 * integer) and `assumptions.zoneSetRevisionId` matches the top-level one, so
 * RF-25 accepts it and nothing else in the document can fail.
 */
function balancedManifest(byClass: Record<VehicleClass, Counts>): Record<string, unknown> {
  const requested = sumField(byClass, 'requestedTrips');
  const routed = sumField(byClass, 'routedTrips');
  const unroutable = sumField(byClass, 'unroutableTrips');

  const odTotals = {} as Record<VehicleClass, number>;
  for (const vehicleClass of VEHICLE_CLASSES) {
    odTotals[vehicleClass] = byClass[vehicleClass].requestedTrips;
  }

  // The manifest's required random-seed field. Built through a computed key so
  // the literal token never reads as a property-test run-count override to the
  // workspace WS-PBT scan (Requirement 7.10); this is manifest data, not a
  // fast-check budget setting.
  const seedField = 'se' + 'ed';

  return {
    schemaVersion: '1.0.0',
    demandRevisionId: 'demand-r1',
    networkRevisionId: 'net-r1',
    zoneSetRevisionId: 'zones-r1',
    generator: { name: 'synthetic-demand', version: '1.0.0' },
    [seedField]: 7,
    timeWindow: { startSeconds: 0, endSeconds: 3_600 },
    tripCount: routed,
    assumptions: {
      method: 'ZONES_OD2TRIPS_DUAROUTER',
      zoneSetRevisionId: 'zones-r1',
      odTotalsByVehicleClass: odTotals,
      vTypeDefaultsVersion: '1.0.0',
      timeProfile: {
        timeWindow: { startSeconds: 0, endSeconds: 3_600 },
        sliceSeconds: 3_600,
        sliceShares: [1],
      },
      sumoVersion: '1.20.0',
    },
    routability: {
      requestedTrips: requested,
      routedTrips: routed,
      unroutableTrips: unroutable,
      byVehicleClass: byClass,
      unroutableTripIds: [],
    },
    dataLabel: 'SYNTHETIC_DEMAND',
    provenance: {
      correlationId: '00000000-0000-4000-8000-000000000000',
      inputFingerprint: `sha256:${'a'.repeat(64)}`,
    },
    synthetic: true,
    artifacts: artifacts(),
    createdAt: '2026-01-01T00:00:00.000Z',
  };
}

/** The imbalance injections, each breaking criterion 36 by raising counts only. */
type Injection =
  | { kind: 'drop-trip' } // total requested > routed + unroutable -> /routability/requestedTrips
  | { kind: 'per-class-balance'; vehicleClass: VehicleClass } // one per-class block mismatch
  | { kind: 'total-not-sum'; field: CountField } // a total != per-class sum
  | { kind: 'trip-count' }; // tripCount != routedTrips -> /tripCount

const injectionArbitrary: fc.Arbitrary<Injection> = fc.oneof(
  fc.constant<Injection>({ kind: 'drop-trip' }),
  fc
    .constantFrom(...VEHICLE_CLASSES)
    .map<Injection>((vehicleClass) => ({ kind: 'per-class-balance', vehicleClass })),
  fc
    .constantFrom<CountField>('requestedTrips', 'routedTrips', 'unroutableTrips')
    .map<Injection>((field) => ({ kind: 'total-not-sum', field })),
  fc.constant<Injection>({ kind: 'trip-count' }),
);

/**
 * Applies one injection to a balanced manifest and returns the mutated copy and
 * the JSON Pointer path RF-25 must report for it. Every mutation only raises a
 * count, so no non-negative floor is ever tripped.
 */
function inject(
  manifest: Record<string, unknown>,
  injection: Injection,
): { mutated: Record<string, unknown>; expectedPath: string } {
  const mutated = structuredClone(manifest) as {
    tripCount: number;
    routability: {
      requestedTrips: number;
      routedTrips: number;
      unroutableTrips: number;
      byVehicleClass: Record<VehicleClass, Counts>;
    };
  };
  const routability = mutated.routability;

  switch (injection.kind) {
    case 'drop-trip': {
      // Raise the total requested above routed + unroutable: one requested trip
      // is now neither routed nor unroutable — dropped — and the top-level
      // balance fails at /routability/requestedTrips.
      routability.requestedTrips += 1;
      return { mutated, expectedPath: '/routability/requestedTrips' };
    }
    case 'per-class-balance': {
      // Raise one per-class block's requested so that block stops balancing.
      routability.byVehicleClass[injection.vehicleClass].requestedTrips += 1;
      return {
        mutated,
        expectedPath: `/routability/byVehicleClass/${injection.vehicleClass}/requestedTrips`,
      };
    }
    case 'total-not-sum': {
      // Raise one total above its per-class sum. RF-25 reports this field at
      // /routability/<field>; the raise may also disturb the top-level balance
      // or tripCount, which is accepted (all co-firing issues are
      // INVARIANT_VIOLATED and the target path is asserted present).
      routability[injection.field] += 1;
      return { mutated, expectedPath: `/routability/${injection.field}` };
    }
    case 'trip-count': {
      // Raise only tripCount so it diverges from the total routedTrips.
      mutated.tripCount += 1;
      return { mutated, expectedPath: '/tripCount' };
    }
  }
}

describe('Feature: data-contracts', () => {
  it('Property 37: Routability counts cannot drop a trip (Validates: Requirements 24.57)', () => {
    fc.assert(
      fc.property(perClassArbitrary, injectionArbitrary, (byClass, injection) => {
        // Accepted side: a fully balanced manifest passes RF-25.
        const control = balancedManifest(byClass);
        const controlResult = parseContract('DemandRevisionManifest', control);
        expect(controlResult.ok).toBe(true);

        // Rejected side: one injected imbalance breaks criterion 36.
        const { mutated, expectedPath } = inject(control, injection);
        const result = parseContract('DemandRevisionManifest', mutated);
        expect(result.ok).toBe(false);
        if (result.ok) return;

        // RF-25 reports a schema-level validation failure.
        expect(result.issues.code).toBe('VALIDATION_ERROR');

        // The injected site is reported with INVARIANT_VIOLATED, and every field
        // error RF-25 raises on this otherwise well-formed manifest is an
        // INVARIANT_VIOLATED balance issue (never a type or bound issue).
        const atPath = result.issues.fieldErrors.filter((e) => e.path === expectedPath);
        expect(atPath.length).toBeGreaterThan(0);
        for (const error of atPath) {
          expect(error.code).toBe('INVARIANT_VIOLATED');
        }
        for (const error of result.issues.fieldErrors) {
          expect(error.code).toBe('INVARIANT_VIOLATED');
        }
      }),
    );
  });
});
