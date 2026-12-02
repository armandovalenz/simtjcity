// @vitest-environment node
// Bridge height profile: ground joints, mid-span height, monotonic approaches, short-chain clamp,
// layer-to-layer joints.
import { describe, expect, it } from 'vitest';
import { buildBridgeChains } from './bridge-chains';
import {
  DECK_METERS_PER_LEVEL,
  EASE_MAX_METERS,
  EASE_MIN_METERS,
  deckHeightForLayer,
  easeLength,
  makeProfile,
  profileHeight,
  resolveProfiles,
} from './bridge-profile';
import { bridgeFeature, FRAME } from './testing';

describe('makeProfile / profileHeight', () => {
  it('is 0 at ground joints and the layer height mid-span', () => {
    const p = makeProfile(300, deckHeightForLayer(1), 0, 0);
    expect(profileHeight(p, 0)).toBe(0);
    expect(profileHeight(p, 300)).toBeCloseTo(0, 9);
    expect(profileHeight(p, 150)).toBe(6.5);
    expect(p.easeStart).toBe(EASE_MIN_METERS);
  });

  it('eases one level over 40 m and two levels over 80 m', () => {
    expect(easeLength(DECK_METERS_PER_LEVEL)).toBe(40);
    expect(easeLength(2 * DECK_METERS_PER_LEVEL)).toBe(80);
    expect(easeLength(5 * DECK_METERS_PER_LEVEL)).toBe(EASE_MAX_METERS);
    expect(deckHeightForLayer(0)).toBe(6.5);
    expect(deckHeightForLayer(2)).toBe(13);
  });

  it('climbs monotonically on each approach', () => {
    const p = makeProfile(400, 13, 0, 0);
    let last = -1;
    for (let s = 0; s <= p.easeStart; s += 1) {
      const h = profileHeight(p, s);
      expect(h).toBeGreaterThanOrEqual(last);
      last = h;
    }
    last = Infinity;
    for (let s = p.length - p.easeEnd; s <= p.length; s += 1) {
      const h = profileHeight(p, s);
      expect(h).toBeLessThanOrEqual(last);
      last = h;
    }
  });

  it('lowers the deck of a chain too short for its eases', () => {
    const p = makeProfile(30, 6.5, 0, 0);
    expect(p.deck).toBeLessThan(6.5);
    expect(p.deck).toBeGreaterThan(0);
    expect(p.easeStart + p.easeEnd).toBeLessThanOrEqual(30 + 1e-9);
    expect(profileHeight(p, 0)).toBe(0);
    expect(profileHeight(p, 30)).toBeCloseTo(0, 9);
    expect(profileHeight(p, 15)).toBeCloseTo(p.deck, 6);
  });
});

describe('resolveProfiles', () => {
  it('meets a chain of another layer at the lower deck height (layer-to-layer joint)', () => {
    const { chains } = buildBridgeChains(
      [
        bridgeFeature(
          [
            [0, 0],
            [200, 0],
          ],
          { layer: 1 },
        ),
        bridgeFeature(
          [
            [200, 0],
            [400, 0],
          ],
          { layer: 2 },
        ),
      ],
      FRAME,
      { zoom: 16 },
    );
    const profiles = resolveProfiles(chains);
    const low = chains.findIndex((c) => c.layer === 1);
    const high = chains.findIndex((c) => c.layer === 2);
    const pl = profiles[low];
    const ph = profiles[high];
    if (pl === undefined || ph === undefined) throw new Error('missing profile');
    // The low chain keeps 6.5 m at the joint, the high one eases down from 13 m to meet it.
    const nearJoint = (x: number | undefined): boolean => Math.abs((x ?? 0) - 200) < 1;
    const lowAtJoint = nearJoint(chains[low]?.xy[0]?.[0]) ? 0 : pl.length;
    const highAtJoint = nearJoint(chains[high]?.xy[0]?.[0]) ? 0 : ph.length;
    expect(profileHeight(pl, lowAtJoint)).toBeCloseTo(6.5, 6);
    expect(profileHeight(ph, highAtJoint)).toBeCloseTo(6.5, 6);
    expect(profileHeight(ph, ph.length / 2)).toBeCloseTo(13, 6);
    expect(pl.endKind === 'joint' || pl.startKind === 'joint').toBe(true);
  });

  it('lands a ramp ending mid-span on the other chain at its height', () => {
    const { chains } = buildBridgeChains(
      [
        bridgeFeature(
          [
            [0, 0],
            [400, 0],
          ],
          { layer: 2 },
        ),
        bridgeFeature(
          [
            [200, -150],
            [200, 0.4],
          ],
          { layer: 1, ramp: 1 },
        ),
      ],
      FRAME,
      { zoom: 16 },
    );
    const profiles = resolveProfiles(chains);
    const ramp = chains.findIndex((c) => c.ramp);
    const p = profiles[ramp];
    if (p === undefined) throw new Error('missing profile');
    const top = Math.abs((chains[ramp]?.xy[0]?.[1] ?? 0) - 0.4) < 1 ? 0 : p.length;
    expect(profileHeight(p, top)).toBeCloseTo(13, 6);
    expect(profileHeight(p, p.length - top)).toBeCloseTo(0, 6);
  });

  it('keeps the height at an end cut by the queried extent', () => {
    const { chains } = buildBridgeChains(
      [
        bridgeFeature([
          [0, 0],
          [300, 0],
        ]),
      ],
      FRAME,
      { zoom: 16 },
    );
    const profiles = resolveProfiles(chains, {
      bounds: { minX: -500, minY: -500, maxX: 302, maxY: 500 },
    });
    const p = profiles[0];
    if (p === undefined) throw new Error('missing profile');
    const kinds = [p.startKind, p.endKind].sort();
    expect(kinds).toEqual(['ground', 'open']);
  });
});
