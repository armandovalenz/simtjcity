// Property 35 (design "Correctness Properties"; FIELD_CODE_RULES, Requirement
// 24.18): `bus` is never an accepted Vehicle_Class. A `bus` in an OdCell's
// `vehicleClass` fails the `VehicleClass` enum, and `errors/adapter.ts` maps that
// INVALID_ENUM at a `…/vehicleClass` pointer with input `"bus"` to the domain
// field code OD_BUS_NOT_ALLOWED, under the top-level code VALIDATION_ERROR. The
// rejection is specific to `bus`: every other VEHICLE_CLASSES value is accepted
// at the same position.
//
// Requirements 24.54, 24.55.

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { toJsonPointer } from '../errors/adapter.js';
import { parseContract } from '../validate.js';
import {
  createDemandBuildRequestArbitrary,
  odCellArbitrary,
  odMatrixArbitrary,
} from '../testing/arbitraries.js';
import { VEHICLE_CLASSES } from './vehicle-class.js';

type OdCell = {
  originZoneId: string;
  destinationZoneId: string;
  vehicleClass: string;
  vehiclesPerHour: number;
};

/** Replace the `vehicleClass` of the OdCell at `tokens` with `value`. */
function withVehicleClassAt(doc: unknown, tokens: readonly (string | number)[], value: string): unknown {
  const [head, ...rest] = tokens;
  if (head === undefined) {
    const cell = doc as OdCell;
    return { ...cell, vehicleClass: value };
  }
  if (Array.isArray(doc)) {
    const copy = [...(doc as unknown[])];
    copy[head as number] = withVehicleClassAt(copy[head as number], rest, value);
    return copy;
  }
  const obj = doc as Record<string, unknown>;
  return { ...obj, [head]: withVehicleClassAt(obj[head], rest, value) };
}

/**
 * A placement of a `vehicleClass` field inside a registered Contract: the
 * Contract to parse, a document seed, the path tokens to the OdCell, and the
 * JSON Pointer of that cell's `vehicleClass`.
 */
interface Placement {
  readonly contract: 'OdCell' | 'OdMatrix' | 'CreateDemandBuildRequest';
  readonly document: unknown;
  readonly tokens: readonly (string | number)[];
  readonly vehicleClassPointer: string;
}

/** A single OdCell: the vehicleClass is at `/vehicleClass`. */
const odCellPlacement: fc.Arbitrary<Placement> = odCellArbitrary.map((cell) => ({
  contract: 'OdCell',
  document: cell,
  tokens: [],
  vehicleClassPointer: toJsonPointer(['vehicleClass']),
}));

/**
 * A standalone OdMatrix with at least one cell, with one cell index chosen: the
 * vehicleClass is at `/{k}/vehicleClass`.
 */
const odMatrixPlacement: fc.Arbitrary<Placement> = odMatrixArbitrary
  .filter((cells) => cells.length > 0)
  .chain((cells) =>
    fc.integer({ min: 0, max: cells.length - 1 }).map((k) => ({
      contract: 'OdMatrix' as const,
      document: cells,
      tokens: [k],
      vehicleClassPointer: toJsonPointer([k, 'vehicleClass']),
    })),
  );

/**
 * A CreateDemandBuildRequest whose `odMatrix` has at least one cell, with one
 * cell index chosen: the vehicleClass is at `/odMatrix/{k}/vehicleClass`.
 */
const createDemandBuildRequestPlacement: fc.Arbitrary<Placement> = createDemandBuildRequestArbitrary
  .filter((request) => (request as { odMatrix: unknown[] }).odMatrix.length > 0)
  .chain((request) => {
    const cells = (request as { odMatrix: unknown[] }).odMatrix;
    return fc.integer({ min: 0, max: cells.length - 1 }).map((k) => ({
      contract: 'CreateDemandBuildRequest' as const,
      document: request,
      tokens: ['odMatrix', k],
      vehicleClassPointer: toJsonPointer(['odMatrix', k, 'vehicleClass']),
    }));
  });

const placementArbitrary: fc.Arbitrary<Placement> = fc.oneof(
  odCellPlacement,
  odMatrixPlacement,
  createDemandBuildRequestPlacement,
);

/** A non-bus Vehicle_Class value to use as the accepted counterpart. */
const nonBusVehicleClassArbitrary = fc.constantFrom(...VEHICLE_CLASSES);

describe('Feature: data-contracts', () => {
  it('OdCell/OdMatrix/CreateDemandBuildRequest seeds are all accepted before tampering', () => {
    fc.assert(
      fc.property(placementArbitrary, ({ contract, document }) => {
        const result = parseContract(contract, document);
        expect(result.ok).toBe(true);
      }),
    );
  });

  it("`bus` is never one of the accepted VehicleClass values", () => {
    expect([...VEHICLE_CLASSES]).not.toContain('bus');
  });

  it('Property 35: `bus` is never an accepted vehicle class (TypeScript) (Validates: Requirements 24.54, 24.55)', () => {
    fc.assert(
      fc.property(
        placementArbitrary,
        nonBusVehicleClassArbitrary,
        ({ contract, document, tokens, vehicleClassPointer }, acceptedClass) => {
          // A `bus` cell is rejected: top code VALIDATION_ERROR and a single
          // OD_BUS_NOT_ALLOWED field error at the bus cell's vehicleClass path.
          const busDoc = withVehicleClassAt(document, tokens, 'bus');
          const busResult = parseContract(contract, busDoc);
          expect(busResult.ok).toBe(false);
          if (busResult.ok) return;
          expect(busResult.issues.code).toBe('VALIDATION_ERROR');
          const busErrors = busResult.issues.fieldErrors.filter(
            (fe) => fe.path === vehicleClassPointer,
          );
          expect(busErrors.map((fe) => [fe.path, fe.code])).toEqual([
            [vehicleClassPointer, 'OD_BUS_NOT_ALLOWED'],
          ]);
          expect(typeof busErrors[0]?.message).toBe('string');

          // The same position accepts every real Vehicle_Class, so the rejection
          // is specific to `bus`, not to the position or the surrounding document.
          const acceptedDoc = withVehicleClassAt(document, tokens, acceptedClass);
          const acceptedResult = parseContract(contract, acceptedDoc);
          expect(acceptedResult.ok).toBe(true);
        },
      ),
    );
  });
});
