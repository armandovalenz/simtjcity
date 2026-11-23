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
  // Feature: 3d-playback, Property 44: The card is placed beside the vehicle, inside the viewport minus the insets, or docked
  it('Property 44: The card is placed beside the vehicle, inside the viewport minus the insets, or docked (Validates: Requirements 27.10, 29.3)', () => {
    fc.assert(
      fc.property(
        num(-300, 1500),
        num(-300, 1000),
        num(160, 330),
        num(100, 400),
        num(200, 1400),
        num(200, 900),
        // Insets: the player bar below and open panels beside (Requirement 29.3); zero is allowed.
        fc.record({ left: num(0, 300), top: num(0, 80), right: num(0, 300), bottom: num(0, 160) }),
        (vx, vy, cw, ch, vw, vh, insets) => {
          const viewport = { w: vw, h: vh };
          const card = { w: cw, h: ch };
          const p = anchorCard({ vehicle: { x: vx, y: vy }, card, viewport, insets });
          const onScreen = vx >= 0 && vy >= 0 && vx <= vw && vy <= vh;
          if (!onScreen) {
            // An off-screen vehicle always docks.
            expect(p.docked).toBe(true);
            return;
          }
          if (p.docked) return;
          const m = CARD_VIEWPORT_MARGIN_PIXELS;
          // Inside the viewport minus the insets, with the margin: never under the bar or a panel.
          expect(p.x).toBeGreaterThanOrEqual(insets.left + m - 1e-9);
          expect(p.y).toBeGreaterThanOrEqual(insets.top + m - 1e-9);
          expect(p.x + cw).toBeLessThanOrEqual(vw - insets.right - m + 1e-9);
          expect(p.y + ch).toBeLessThanOrEqual(vh - insets.bottom - m + 1e-9);
          // Never over the vehicle.
          expect(
            overlapsClearance(p.x, p.y, card, { x: vx, y: vy }, CARD_VEHICLE_CLEARANCE_PIXELS),
          ).toBe(false);
        },
      ),
    );
  });

  it('keeps the card above a bottom bar, and docks when the insets leave no room', () => {
    const base = {
      vehicle: { x: 300, y: 400 },
      card: { w: 200, h: 120 },
      viewport: { w: 800, h: 500 },
    };
    const p = anchorCard({ ...base, insets: { left: 0, top: 0, right: 0, bottom: 100 } });
    expect(p.docked).toBe(false);
    expect(p.y + 120).toBeLessThanOrEqual(500 - 100 - CARD_VIEWPORT_MARGIN_PIXELS);
    expect(anchorCard({ ...base, insets: { left: 0, top: 0, right: 0, bottom: 380 } }).docked).toBe(
      true,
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
