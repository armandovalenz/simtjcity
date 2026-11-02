// Property 34 (design "Correctness Properties", RF-16; Requirements 24.7, 24.8):
// Zone kind rules. For any generated `Zone` or `ZoneInput` with a random `kind`
// and random edge lists, `parseContract` accepts it exactly when RF-16 holds:
//
//   - an INTERNAL zone has an empty `gatewayEdgeIds` (24.7);
//   - a SURROUNDING zone has `sourceEdgeIds` and `sinkEdgeIds` both subsets of
//     `gatewayEdgeIds` (24.8);
//   - each of the three edge lists is unique.
//
// A violation is reported at `/properties/gatewayEdgeIds` (an INTERNAL zone with
// any gateway, or a duplicate inside the gateway list) or at the offending
// source/sink entry `/properties/{sourceEdgeIds|sinkEdgeIds}/{k}` (a non-gateway
// entry under SURROUNDING, or a duplicate inside that list). The top-level code
// is VALIDATION_ERROR, and every reported field code is INVARIANT_VIOLATED
// (kind/subset rule) or DUPLICATE (uniqueness rule), per RF-16 in
// `demand/zones.ts`.
//
// A ZoneInput omits `sourceEdgeIds`/`sinkEdgeIds`; RF-16 treats the absent lists
// as empty, so a ZoneInput is accepted exactly on its gateway rules alone. The
// generator deliberately drives every branch: INTERNAL with and without
// gateways, SURROUNDING with subset and non-subset source/sink lists, and each
// list with and without a duplicated entry. Edge IDs are drawn from a small pool
// of valid SumoIds so overlaps, subsets and duplicates all arise naturally.
//
// Validates: Requirements 24.7, 24.8

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { parseContract } from '../validate.js';

/** A small pool of valid `SumoIdSchema` edge IDs, so lists overlap and repeat. */
const EDGE_POOL = ['e1', 'e2', 'e3', 'e4', 'e5'] as const;

/** A list of 0..4 edge IDs drawn (with possible repeats) from the pool. */
const edgeListArbitrary: fc.Arbitrary<string[]> = fc.array(fc.constantFrom(...EDGE_POOL), {
  maxLength: 4,
});

const geometry = {
  type: 'Polygon' as const,
  coordinates: [
    [
      [-117.05, 32.52],
      [-117.03, 32.52],
      [-117.03, 32.54],
      [-117.05, 32.54],
      [-117.05, 32.52],
    ],
  ],
};

interface EdgeLists {
  readonly kind: 'INTERNAL' | 'SURROUNDING';
  readonly gatewayEdgeIds: readonly string[];
  readonly sourceEdgeIds: readonly string[];
  readonly sinkEdgeIds: readonly string[];
}

const edgeListsArbitrary: fc.Arbitrary<EdgeLists> = fc.record({
  kind: fc.constantFrom('INTERNAL' as const, 'SURROUNDING' as const),
  gatewayEdgeIds: edgeListArbitrary,
  sourceEdgeIds: edgeListArbitrary,
  sinkEdgeIds: edgeListArbitrary,
});

/** Builds a `Zone` feature carrying all three edge lists. */
function zoneFrom(lists: EdgeLists): Record<string, unknown> {
  return {
    type: 'Feature',
    geometry,
    properties: {
      zoneId: 'z1',
      name: 'Zone One',
      kind: lists.kind,
      gatewayEdgeIds: [...lists.gatewayEdgeIds],
      sourceEdgeIds: [...lists.sourceEdgeIds],
      sinkEdgeIds: [...lists.sinkEdgeIds],
    },
  };
}

/** Builds a `ZoneInput` feature: a Zone feature without the two derived lists. */
function zoneInputFrom(lists: EdgeLists): Record<string, unknown> {
  return {
    type: 'Feature',
    geometry,
    properties: {
      zoneId: 'z1',
      name: 'Zone One',
      kind: lists.kind,
      gatewayEdgeIds: [...lists.gatewayEdgeIds],
    },
  };
}

/** True when the list holds no repeated entry (RF-16 uniqueness). */
function isUnique(edges: readonly string[]): boolean {
  return new Set(edges).size === edges.length;
}

/** The JSON Pointers at which RF-16 reports an issue for these lists, in report order. */
function expectedViolationPaths(lists: EdgeLists, hasDerivedLists: boolean): string[] {
  const paths: string[] = [];
  const gateways = new Set(lists.gatewayEdgeIds);
  const sources = hasDerivedLists ? lists.sourceEdgeIds : [];
  const sinks = hasDerivedLists ? lists.sinkEdgeIds : [];

  // Uniqueness issues come first, in list then index order (gateway, source, sink).
  const reportDuplicates = (edges: readonly string[], list: string): void => {
    const seen = new Set<string>();
    edges.forEach((edge, index) => {
      if (seen.has(edge)) paths.push(`/properties/${list}/${String(index)}`);
      else seen.add(edge);
    });
  };
  reportDuplicates(lists.gatewayEdgeIds, 'gatewayEdgeIds');
  reportDuplicates(sources, 'sourceEdgeIds');
  reportDuplicates(sinks, 'sinkEdgeIds');

  // Then the kind rule.
  if (lists.kind === 'INTERNAL') {
    if (lists.gatewayEdgeIds.length > 0) paths.push('/properties/gatewayEdgeIds');
    return paths;
  }
  // SURROUNDING: each non-gateway source then sink entry, in index order.
  sources.forEach((edge, index) => {
    if (!gateways.has(edge)) paths.push(`/properties/sourceEdgeIds/${String(index)}`);
  });
  sinks.forEach((edge, index) => {
    if (!gateways.has(edge)) paths.push(`/properties/sinkEdgeIds/${String(index)}`);
  });
  return paths;
}

describe('Feature: data-contracts', () => {
  it('Property 34: Zone kind rules (Validates: Requirements 24.7, 24.8)', () => {
    const contractAndBuilder = fc.constantFrom(
      { contract: 'Zone' as const, hasDerivedLists: true, build: zoneFrom },
      { contract: 'ZoneInput' as const, hasDerivedLists: false, build: zoneInputFrom },
    );

    fc.assert(
      fc.property(contractAndBuilder, edgeListsArbitrary, ({ contract, hasDerivedLists, build }, lists) => {
        const doc = build(lists);
        const result = parseContract(contract, doc);

        // Reference RF-16 predicate. For a ZoneInput the derived lists are absent
        // and treated as empty, so they never contribute a violation.
        const sources = hasDerivedLists ? lists.sourceEdgeIds : [];
        const sinks = hasDerivedLists ? lists.sinkEdgeIds : [];
        const gateways = new Set(lists.gatewayEdgeIds);
        const uniqueOk = isUnique(lists.gatewayEdgeIds) && isUnique(sources) && isUnique(sinks);
        const kindOk =
          lists.kind === 'INTERNAL'
            ? lists.gatewayEdgeIds.length === 0
            : sources.every((e) => gateways.has(e)) && sinks.every((e) => gateways.has(e));
        const shouldAccept = uniqueOk && kindOk;

        if (shouldAccept) {
          expect(result.ok).toBe(true);
          return;
        }

        expect(result.ok).toBe(false);
        if (result.ok) return;
        expect(result.issues.code).toBe('VALIDATION_ERROR');

        // Every reported field error sits at a gateway/source/sink path, and the
        // set of reported paths equals the RF-16 reference set.
        const reportedPaths = result.issues.fieldErrors.map((fe) => fe.path);
        const expectedPaths = expectedViolationPaths(lists, hasDerivedLists);
        expect(new Set(reportedPaths)).toEqual(new Set(expectedPaths));

        // Every field code is one of RF-16's two: DUPLICATE (uniqueness) or
        // INVARIANT_VIOLATED (the kind/subset rule).
        for (const fe of result.issues.fieldErrors) {
          expect(['DUPLICATE', 'INVARIANT_VIOLATED']).toContain(fe.code);
          expect(fe.path.startsWith('/properties/')).toBe(true);
        }
      }),
    );
  });
});
