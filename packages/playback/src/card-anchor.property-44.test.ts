import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  anchorCard,
  CARD_VEHICLE_CLEARANCE_PIXELS,
  CARD_VIEWPORT_MARGIN_PIXELS,
  overlapsClearance,
} from './card-anchor.js';

const num = (min: number, max: number): fc.Arbitrary<number> =>
  fc.double({ min, max, noNaN: true, noDefaultInfinity: true });

describe('Feature: 3d-playback', () => {
  // Feature: 3d-playback, Property 44: The card is placed beside the vehicle, inside the viewport, or docked
  it('Property 44: The card is placed beside the vehicle, inside the viewport, or docked (Validates: Requirements 27.10)', () => {
    fc.assert(
      fc.property(
        num(-300, 1500),
        num(-300, 1000),
        num(160, 330),
        num(100, 400),
        num(200, 1400),
        num(200, 900),
        (vx, vy, cw, ch, vw, vh) => {
          const viewport = { w: vw, h: vh };
          const card = { w: cw, h: ch };
          const p = anchorCard({ vehicle: { x: vx, y: vy }, card, viewport });
          const onScreen = vx >= 0 && vy >= 0 && vx <= vw && vy <= vh;
          if (!onScreen) {
            // An off-screen vehicle always docks.
            expect(p.docked).toBe(true);
            return;
          }
          if (p.docked) return;
          const m = CARD_VIEWPORT_MARGIN_PIXELS;
          // Inside the viewport, with the margin.
          expect(p.x).toBeGreaterThanOrEqual(m - 1e-9);
          expect(p.y).toBeGreaterThanOrEqual(m - 1e-9);
          expect(p.x + cw).toBeLessThanOrEqual(vw - m + 1e-9);
          expect(p.y + ch).toBeLessThanOrEqual(vh - m + 1e-9);
          // Never over the vehicle.
          expect(
            overlapsClearance(p.x, p.y, card, { x: vx, y: vy }, CARD_VEHICLE_CLEARANCE_PIXELS),
          ).toBe(false);
        },
      ),
    );
  });

  it('docks when the vehicle is on screen but no side has room', () => {
    expect(
      anchorCard({
        vehicle: { x: 100, y: 100 },
        card: { w: 300, h: 300 },
        viewport: { w: 320, h: 320 },
      }).docked,
    ).toBe(true);
  });
});
