// Properties 35 to 37 (Requirements 24.6, 24.8, 24.9): variant and colour are deterministic per
// vehicle ID and in range; scaling hits the SUMO length; the forward basis is a rotation that puts
// the declared nose on +y.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  PAINT_PALETTES,
  VEHICLE_HEIGHT_RANGE_METERS,
  VEHICLE_MODELS,
  applyForwardBasis,
  bodyColourFor,
  modelScale,
  scaledSize,
  variantIndexFor,
  type ModelForward,
  type ModelVehicleClass,
} from './vehicle-models.js';

const idArb = fc.string({ minLength: 1, maxLength: 24 });
const classArb = fc.constantFrom(...(Object.keys(PAINT_PALETTES) as ModelVehicleClass[]));
const forwardArb = fc.constantFrom<ModelForward>('+x', '-x', '+z', '-z');

describe('vehicle model properties', () => {
  // Validates: Requirements 24.6
  it('Property 35: variant and body colour are in range and a function of the vehicle ID only', () => {
    fc.assert(
      fc.property(idArb, fc.integer({ min: 1, max: 40 }), classArb, (id, count, key) => {
        const a = variantIndexFor(id, count);
        expect(a).toBe(variantIndexFor(id, count));
        expect(a).toBeGreaterThanOrEqual(0);
        expect(a).toBeLessThan(count);
        const colour = bodyColourFor(id, key);
        expect(colour).toBe(bodyColourFor(id, key));
        if (PAINT_PALETTES[key].length === 0) expect(colour).toBeNull();
        else expect(PAINT_PALETTES[key].map((p) => p.hex)).toContain(colour);
      }),
    );
  });
  // Validates: Requirements 24.8
  it('Property 36: any positive SUMO length gives that exact length and a height inside the class range', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...VEHICLE_MODELS),
        fc.double({ min: 0.5, max: 30, noNaN: true }),
        (model, length) => {
          const size = scaledSize(model, length);
          expect(size.length).toBeCloseTo(length, 6);
          const [lo, hi] = VEHICLE_HEIGHT_RANGE_METERS[model.vehicleClass];
          expect(size.height).toBeGreaterThanOrEqual(lo - 1e-9);
          expect(size.height).toBeLessThanOrEqual(hi + 1e-9);
          const s = modelScale(model, length);
          expect(s.sx).toBeGreaterThan(0);
          expect(s.sz).toBeGreaterThan(0);
        },
      ),
    );
  });
  // Validates: Requirements 24.9
  it('Property 37: the forward basis keeps lengths and sends the declared forward axis to +y', () => {
    fc.assert(
      fc.property(
        forwardArb,
        fc.tuple(
          fc.double({ min: -10, max: 10, noNaN: true }),
          fc.double({ min: -10, max: 10, noNaN: true }),
          fc.double({ min: -10, max: 10, noNaN: true }),
        ),
        (axis, v) => {
          const out = applyForwardBasis(axis, v);
          expect(Math.hypot(...out)).toBeCloseTo(Math.hypot(...v), 6);
          const unit = { '+x': [1, 0, 0], '-x': [-1, 0, 0], '+z': [0, 0, 1], '-z': [0, 0, -1] }[
            axis
          ] as [number, number, number];
          expect(applyForwardBasis(axis, unit)[1]).toBe(1);
        },
      ),
    );
  });
});
