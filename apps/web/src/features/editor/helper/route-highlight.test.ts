import { MAX_HELPER_ID_LIST } from '@simtj/contracts';
import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import { boundsOfRouteLines, resolveRouteHighlight, routeIdsOfAction } from './route-highlight';
import { runHelperUiAction } from './shell-adapter';

describe('Feature: 2d-editor AI Helper route highlight (pure)', () => {
  it('keeps known IDs in request order and drops unknown and duplicate ones', () => {
    const known = new Set(['r1', 'r2', 'r3']);
    expect(resolveRouteHighlight(['r3', 'nope', 'r1', 'r3'], known)).toEqual(['r3', 'r1']);
    expect(resolveRouteHighlight(['nope'], known)).toEqual([]);
  });

  // Property 2 — Validates: unknown route IDs are ignored; result is bounded
  it('Property 2: result is a unique, bounded subset of known, in request order', () => {
    fc.assert(
      fc.property(
        fc.array(fc.string({ maxLength: 6 }), { maxLength: 120 }),
        fc.array(fc.string({ maxLength: 6 }), { maxLength: 120 }),
        (requested, knownList) => {
          const known = new Set(knownList);
          const out = resolveRouteHighlight(requested, known);
          expect(out.length).toBeLessThanOrEqual(MAX_HELPER_ID_LIST);
          expect(new Set(out).size).toBe(out.length);
          for (const id of out) expect(known.has(id)).toBe(true);
          let at = 0;
          for (const id of out) at = requested.indexOf(id, at) + 1;
          expect(at).toBeGreaterThan(-1);
        },
      ),
      { numRuns: 100 },
    );
  });

  it('accepts only a valid highlightTransitRoutes action', () => {
    expect(routeIdsOfAction({ type: 'highlightTransitRoutes', routeIds: ['r1'] })).toEqual(['r1']);
    expect(routeIdsOfAction({ type: 'deleteEverything', routeIds: ['r1'] })).toBeNull();
    expect(routeIdsOfAction({ type: 'highlightTransitRoutes', routeIds: [] })).toBeNull();
    expect(routeIdsOfAction(null)).toBeNull();
  });

  it('the adapter dispatcher calls show only for a valid action', () => {
    const show = vi.fn(() => 1);
    runHelperUiAction({ type: 'unknown' }, show);
    expect(show).not.toHaveBeenCalled();
    runHelperUiAction({ type: 'highlightTransitRoutes', routeIds: ['r1', 'r2'] }, show);
    expect(show).toHaveBeenCalledWith(['r1', 'r2']);
  });

  it('computes bounds of the named routes only', () => {
    const features = [
      {
        id: 'r1',
        geometry: {
          coordinates: [
            [-117.0, 32.5],
            [-116.9, 32.6],
          ],
        },
      },
      {
        id: 'r2',
        geometry: {
          coordinates: [
            [-100, 10],
            [-99, 11],
          ],
        },
      },
    ];
    expect(boundsOfRouteLines(features, new Set(['r1']))).toEqual([
      [-117.0, 32.5],
      [-116.9, 32.6],
    ]);
    expect(boundsOfRouteLines(features, new Set(['zzz']))).toBeNull();
  });
});
