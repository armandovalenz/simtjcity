// @vitest-environment node
// Feature: 3d-playback-bridges, Property B2: approach continuity
// Validates: interchange stacking (a ground slip road continuing a flyover ramp meets it at the
// same height, never climbs above that joint, and descends monotonically to the ground).
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { RawBridgeFeature } from './bridge-chains';
import type { XY } from './bridge-geo';
import { buildBridgeModel } from './bridge-model';
import { deckHeightForLayer, profileHeight } from './bridge-profile';
import { bridgeFeature, FRAME, lngLatLine } from './testing';

describe('Property B2: approach continuity', () => {
  it('holds for any flyover length, layer, approach length and bearing change', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 30, max: 400, noNaN: true }),
        fc.integer({ min: 1, max: 4 }),
        fc.double({ min: 10, max: 400, noNaN: true }),
        fc.double({ min: -30, max: 30, noNaN: true }),
        (flyLength, layer, rampLength, turnDeg) => {
          const turn = (turnDeg * Math.PI) / 180;
          const joint: XY = [flyLength, 0];
          const far: XY = [flyLength + rampLength * Math.cos(turn), rampLength * Math.sin(turn)];
          const approach: RawBridgeFeature = {
            geometry: { type: 'LineString', coordinates: lngLatLine([joint, far]) },
            properties: { class: 'motorway', ramp: 1, oneway: 1 },
            approach: true,
          };
          const m = buildBridgeModel({
            features: [
              bridgeFeature([[0, 0], joint], { layer, ramp: 1, class: 'motorway' }),
              approach,
            ],
            edges: [],
            frame: FRAME,
            zoom: 16,
          });
          const a = m.chains.findIndex((c) => c.approach);
          const b = m.chains.findIndex((c) => !c.approach);
          expect(a).toBeGreaterThanOrEqual(0);
          const ca = m.chains[a];
          const cb = m.chains[b];
          const pa = m.profiles[a];
          const pb = m.profiles[b];
          if (ca === undefined || cb === undefined || pa === undefined || pb === undefined) return;
          const nearJoint = (c: typeof ca): boolean =>
            Math.hypot((c.xy[0] as XY)[0] - joint[0], (c.xy[0] as XY)[1] - joint[1]) < 1;
          const aAt = (s: number): number => profileHeight(pa, nearJoint(ca) ? s : ca.length - s);
          const bJoint = profileHeight(pb, nearJoint(cb) ? 0 : cb.length);
          const eps = 1e-6;
          // Same height on both sides of the joint, at most the flyover's nominal deck.
          expect(Math.abs(aAt(0) - bJoint)).toBeLessThan(eps);
          expect(bJoint).toBeLessThanOrEqual(deckHeightForLayer(layer) + eps);
          // Down to the ground at the far end, monotonic, never above the joint.
          expect(Math.abs(aAt(ca.length))).toBeLessThan(eps);
          let last = Infinity;
          for (let s = 0; s <= ca.length; s += ca.length / 64) {
            const h = aAt(s);
            expect(h).toBeLessThanOrEqual(last + eps);
            expect(h).toBeLessThanOrEqual(aAt(0) + eps);
            expect(h).toBeGreaterThanOrEqual(-eps);
            last = h;
          }
        },
      ),
      { numRuns: 100 },
    );
  });
});
