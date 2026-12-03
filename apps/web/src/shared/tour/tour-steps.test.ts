// Guided tour step model, persistence key and card placement (pure logic).
// The tour has no spec criterion of its own yet, so the property tests below carry descriptive
// names instead of a `Property N` from a design.md.
import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import en from '../i18n/en-US.json';
import es from '../i18n/es-MX.json';
import { TOUR_EDGE_PX, placeTourCard, spotlightRect, type TourRect } from './tour-placement';
import {
  TOUR_STEPS,
  anchorSelector,
  availableSteps,
  stepAfter,
  type TourAnchor,
} from './tour-steps';
import { TOUR_SEEN_KEY, hasSeenTour, markTourSeen } from './tour-storage';

const ALL_ANCHORS = TOUR_STEPS.flatMap((s) => (s.anchor === null ? [] : [s.anchor]));
const present =
  (...anchors: TourAnchor[]) =>
  (a: TourAnchor): boolean =>
    anchors.includes(a);

describe('TOUR_STEPS', () => {
  it('starts with the centred welcome and features the Spín step', () => {
    expect(TOUR_STEPS.map((s) => s.id)).toEqual([
      'welcome',
      'project',
      'overview',
      'plan',
      'simulate',
      'compare',
      'members',
      'spin',
      'account',
    ]);
    expect(TOUR_STEPS[0]?.anchor).toBeNull();
    expect(TOUR_STEPS.filter((s) => s.featured === true).map((s) => s.id)).toEqual(['spin']);
  });

  it('has every title, body and example in both catalogs', () => {
    const catalogs = { 'en-US': en, 'es-MX': es } as const;
    for (const step of TOUR_STEPS) {
      for (const key of [step.titleKey, step.bodyKey, step.exampleKey]) {
        if (key === undefined) continue;
        const [ns, name] = key.split('.') as ['tour', keyof typeof en.tour];
        expect(ns).toBe('tour');
        expect(catalogs['en-US'].tour[name]).toBeTruthy();
        expect(catalogs['es-MX'].tour[name]).toBeTruthy();
      }
    }
  });

  it('builds a data-tour attribute selector', () => {
    expect(anchorSelector('nav-plan')).toBe('[data-tour="nav-plan"]');
  });
});

describe('availableSteps and stepAfter', () => {
  it('drops a step whose anchor is missing and keeps the unanchored welcome', () => {
    const ids = availableSteps(TOUR_STEPS, present('nav-plan', 'account')).map((s) => s.id);
    expect(ids).toEqual(['welcome', 'plan', 'account']);
  });

  it('skips missing anchors when moving forward and back', () => {
    const has = present(...ALL_ANCHORS.filter((a) => a !== 'nav-members' && a !== 'spin'));
    expect(stepAfter(TOUR_STEPS, has, 'compare', 1)?.id).toBe('account');
    expect(stepAfter(TOUR_STEPS, has, 'account', -1)?.id).toBe('compare');
  });

  it('returns null past the last step and the same step before the first', () => {
    const has = present(...ALL_ANCHORS);
    expect(stepAfter(TOUR_STEPS, has, 'account', 1)).toBeNull();
    expect(stepAfter(TOUR_STEPS, has, 'welcome', -1)?.id).toBe('welcome');
  });

  it('property: walking forward from the first step visits exactly the available steps, in order', () => {
    fc.assert(
      fc.property(fc.subarray(ALL_ANCHORS), (anchors) => {
        const has = present(...anchors);
        const expected = availableSteps(TOUR_STEPS, has).map((s) => s.id);
        const walked: string[] = [];
        let step = expected.length > 0 ? TOUR_STEPS.find((s) => s.id === expected[0]) : undefined;
        while (step !== undefined && walked.length <= TOUR_STEPS.length) {
          walked.push(step.id);
          step = stepAfter(TOUR_STEPS, has, step.id, 1) ?? undefined;
        }
        expect(walked).toEqual(expected);
        expect(walked[0]).toBe('welcome');
      }),
      { numRuns: 100 },
    );
  });
});

describe('tour storage', () => {
  it('uses one namespaced, versioned key that holds no personal data', () => {
    expect(TOUR_SEEN_KEY).toBe('simtj.tour.v1.seen');
    const store = new Map<string, string>();
    const storage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: vi.fn((k: string, v: string) => {
        store.set(k, v);
      }),
    };
    expect(hasSeenTour(storage)).toBe(false);
    markTourSeen(storage);
    expect(storage.setItem).toHaveBeenCalledWith('simtj.tour.v1.seen', '1');
    expect(hasSeenTour(storage)).toBe(true);
  });

  it('reads a throwing storage as seen and ignores a failing write', () => {
    const broken = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    };
    expect(hasSeenTour(broken)).toBe(true);
    expect(() => {
      markTourSeen(broken);
    }).not.toThrow();
  });
});

describe('placeTourCard', () => {
  const viewport = { width: 1280, height: 800 };
  const card = { width: 352, height: 240 };

  it('centres the card when there is no anchor', () => {
    expect(placeTourCard(null, card, viewport)).toEqual({ side: 'center', left: 464, top: 280 });
  });

  it('goes below a header anchor and clamps to the right edge', () => {
    const at = placeTourCard({ left: 1200, top: 10, width: 70, height: 36 }, card, viewport);
    expect(at.side).toBe('below');
    expect(at.left).toBe(viewport.width - card.width - TOUR_EDGE_PX);
  });

  it('flips above an anchor at the bottom of the viewport (the Spín launcher)', () => {
    const at = placeTourCard({ left: 1200, top: 720, width: 56, height: 56 }, card, viewport);
    expect(at.side).toBe('above');
    expect(at.top + card.height).toBeLessThanOrEqual(720);
  });

  it('property: a card that fits stays inside the viewport and off the spotlight', () => {
    const arb = fc
      .record({ vw: fc.integer({ min: 320, max: 2560 }), vh: fc.integer({ min: 320, max: 1600 }) })
      .chain(({ vw, vh }) =>
        fc.record({
          vw: fc.constant(vw),
          vh: fc.constant(vh),
          cw: fc.integer({ min: 40, max: vw - 2 * TOUR_EDGE_PX }),
          ch: fc.integer({ min: 40, max: vh - 2 * TOUR_EDGE_PX }),
          left: fc.integer({ min: 0, max: vw - 1 }),
          top: fc.integer({ min: 0, max: vh - 1 }),
          w: fc.integer({ min: 1, max: 400 }),
          h: fc.integer({ min: 1, max: 200 }),
        }),
      );
    fc.assert(
      fc.property(arb, ({ vw, vh, cw, ch, left, top, w, h }) => {
        const view = { width: vw, height: vh };
        const anchor: TourRect = {
          left,
          top,
          width: Math.min(w, vw - left),
          height: Math.min(h, vh - top),
        };
        const at = placeTourCard(anchor, { width: cw, height: ch }, view);
        expect(at.left).toBeGreaterThanOrEqual(TOUR_EDGE_PX);
        expect(at.top).toBeGreaterThanOrEqual(TOUR_EDGE_PX);
        expect(at.left + cw).toBeLessThanOrEqual(vw - TOUR_EDGE_PX);
        expect(at.top + ch).toBeLessThanOrEqual(vh - TOUR_EDGE_PX);
        if (at.side !== 'center') {
          const hole = spotlightRect(anchor, view);
          const apart =
            at.left >= hole.left + hole.width ||
            at.left + cw <= hole.left ||
            at.top >= hole.top + hole.height ||
            at.top + ch <= hole.top;
          expect(apart).toBe(true);
        }
      }),
      { numRuns: 100 },
    );
  });
});
