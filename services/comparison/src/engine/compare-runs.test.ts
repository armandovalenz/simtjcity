import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { comparisonInputArbitrary, NO_DIFF, type DiffFlags } from '../testing/arbitraries.js';
import { compareRuns } from './compare-runs.js';

const sample = (flags: DiffFlags, n = 1) => {
  const [input] = fc.sample(
    comparisonInputArbitrary({ maxCandidates: n, flags: fc.constant(flags) }),
    1,
  );
  if (!input) throw new Error('no sample');
  return input;
};

describe('compareRuns', () => {
  it('equal inputs are comparable with 5 deltas per candidate in D-02 order', () => {
    const input = sample(NO_DIFF, 2);
    const r = compareRuns(input.baseline, input.candidates);
    expect('rejected' in r).toBe(false);
    if ('rejected' in r) return;
    expect(r.comparable).toBe(true);
    expect(r.deltas).toHaveLength(input.candidates.length * 5);
  });
  it('under STREET_CHANGE a different demandRevisionId is a mismatch with no deltas (16.5)', () => {
    const input = sample({ ...NO_DIFF, demandRevisionId: true });
    const r = compareRuns(input.baseline, input.candidates);
    if ('rejected' in r) throw new Error('unexpected rejection');
    expect(r.comparable).toBe(false);
    expect(r.deltas).toEqual([]);
    expect(r.mismatches.map((m) => m.field)).toEqual(['demandRevisionId']);
    expect(r.provenance).toHaveLength(2);
  });
  it('under DEMAND the same input has deltas and demand totals', () => {
    const input = sample({ ...NO_DIFF, demandRevisionId: true });
    const r = compareRuns(input.baseline, input.candidates, {
      kind: 'DEMAND',
      demand: input.demand,
    });
    if ('rejected' in r) throw new Error('unexpected rejection');
    expect(r.comparable).toBe(true);
    expect(r.deltas).toHaveLength(5);
    expect(r.demandTotals).toHaveLength(2);
    expect(r.comparisonKind).toBe('DEMAND');
  });
  it('under DEMAND a different interventionsChecksum is an INCOMPARABLE_RUNS rejection naming the field', () => {
    const input = sample({ ...NO_DIFF, demandRevisionId: true, interventionsChecksum: true });
    const r = compareRuns(input.baseline, input.candidates, {
      kind: 'DEMAND',
      demand: input.demand,
    });
    expect(r).toEqual({
      rejected: 'INCOMPARABLE_RUNS',
      fieldErrors: [
        { candidateRunId: input.candidates[0]?.run.runId, field: 'interventionsChecksum' },
      ],
    });
  });
  it('under DEMAND an unchanged demand revision is DEMAND_REVISION_NOT_DIFFERENT (SC-6)', () => {
    const input = sample(NO_DIFF);
    const r = compareRuns(input.baseline, input.candidates, {
      kind: 'DEMAND',
      demand: input.demand,
    });
    expect(r).toEqual({
      rejected: 'DEMAND_REVISION_NOT_DIFFERENT',
      candidateRunIds: [input.candidates[0]?.run.runId],
    });
  });
  it('INCOMPARABLE_RUNS wins over DEMAND_REVISION_NOT_DIFFERENT when both occur (SC-6)', () => {
    const [a] = fc.sample(
      comparisonInputArbitrary({
        maxCandidates: 2,
        flags: fc.constant({ ...NO_DIFF, seed: true }),
      }),
      1,
    );
    if (!a) throw new Error('x');
    const bad = a.candidates[0];
    const same = a.candidates[1];
    if (!bad || !same) {
      expect(a.candidates).toHaveLength(1);
      return;
    }
    const sameAsBaseline = { ...same, run: { ...same.run, seed: a.baseline.run.seed } };
    const r = compareRuns(a.baseline, [bad, sameAsBaseline], { kind: 'DEMAND', demand: a.demand });
    expect(r).toMatchObject({ rejected: 'INCOMPARABLE_RUNS' });
  });
  it('does not mutate its inputs', () => {
    const input = sample({ ...NO_DIFF, seed: true }, 2);
    const before = structuredClone(input);
    compareRuns(input.baseline, input.candidates);
    expect(input.baseline).toEqual(before.baseline);
    expect(input.candidates).toEqual(before.candidates);
  });
});
