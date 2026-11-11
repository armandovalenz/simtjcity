// @vitest-environment node
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { anyComparisonResult } from '../testing/arbitraries';
import { buildNotices } from './notices';

describe('Feature: scenario-comparison', () => {
  // Feature: scenario-comparison, Property 32: Notices match the result
  it('Property 32: Notices match the result (Validates: Requirements 4.4, 8.4, 16.16)', () => {
    fc.assert(
      fc.property(anyComparisonResult, (result) => {
        const notices = buildNotices(result);
        const demand = notices.filter((n) => n.kind === 'DEMAND_BANNER');
        expect(demand).toHaveLength(result.comparisonKind === 'DEMAND' ? 1 : 0);
        const seed = notices.filter((n) => n.kind === 'SINGLE_SEED');
        const limitation = result.limitations[0];
        expect(seed).toHaveLength(limitation === undefined ? 0 : 1);
        if (limitation !== undefined)
          expect(seed[0]?.params).toEqual({ seed: String(limitation.seed) });
        const unroutable = result.disclosures.flatMap((d) =>
          d.code === 'UNROUTABLE_TRIPS_DIFFER' ? [d] : [],
        );
        const shown = notices.filter((n) => n.kind === 'UNROUTABLE');
        expect(shown).toHaveLength(unroutable.length);
        for (const n of shown) {
          const d = unroutable.find((u) => u.runId === n.runId);
          expect(n.params).toEqual({
            n: String(d?.baseline.unroutableTrips),
            m: String(d?.candidate.unroutableTrips),
          });
        }
        expect(notices.filter((n) => n.kind === 'SAME_VERSION')).toHaveLength(
          result.disclosures.filter((d) => d.code === 'SAME_SCENARIO_VERSION').length,
        );
        // Fixed order: banner, seed, then per candidate in comparisonRunIds order.
        const rank = (kind: string): number =>
          ({ DEMAND_BANNER: 0, SINGLE_SEED: 1, UNROUTABLE: 2, SAME_VERSION: 3 })[kind] ?? 9;
        const head = notices.filter((n) => rank(n.kind) < 2).map((n) => rank(n.kind));
        expect(head).toEqual([...head].sort());
        expect(notices.slice(0, head.length).every((n) => rank(n.kind) < 2)).toBe(true);
        const perCandidate = notices.slice(head.length);
        const order = perCandidate.map((n) => result.comparisonRunIds.indexOf(n.runId ?? ''));
        expect(order).toEqual([...order].sort((a, b) => a - b));
        for (const runId of result.comparisonRunIds) {
          const mine = perCandidate.filter((n) => n.runId === runId).map((n) => rank(n.kind));
          expect(mine).toEqual([...mine].sort());
        }
      }),
    );
  });
});
