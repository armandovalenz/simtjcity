import type { Run } from '@simtj/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { comparisonInputArbitrary } from '../testing/arbitraries.js';
import { checkRunItems } from './run-items.js';

const runs = (): Run[] => {
  const [input] = fc.sample(comparisonInputArbitrary({ maxCandidates: 2 }), 1);
  if (!input) throw new Error('no sample');
  return [input.baseline.run, ...input.candidates.map((c) => c.run)];
};

describe('checkRunItems', () => {
  it('happy path: returns the baseline and sorted candidates', () => {
    const [b, ...cs] = runs().map((r, i) => ({
      ...r,
      runId: `run-0${String(i)}aaaaaaaaaaaaaaaaaaaaaaaaa`.slice(0, 30),
    }));
    if (!b) throw new Error('x');
    const requested = [
      { path: '/baselineRunId', runId: b.runId },
      ...cs.map((c, k) => ({ path: `/comparisonRunIds/${String(k)}`, runId: c.runId })).reverse(),
    ];
    const items = new Map(
      [b, ...cs].map((r) => [r.runId, { ...r, projectId: b.projectId }] as const),
    );
    const out = checkRunItems({
      requestProjectId: b.projectId,
      requested,
      items,
      visibleProjectIds: new Set([b.projectId]),
    });
    expect(out.ok && out.runs.candidates.map((c) => c.runId)).toEqual(
      cs.map((c) => c.runId).sort(),
    );
  });
  it('a missing run is NOT_FOUND with no field error', () => {
    const out = checkRunItems({
      requestProjectId: 'prj-a',
      requested: [{ path: '/baselineRunId', runId: 'run-x' }],
      items: new Map(),
      visibleProjectIds: new Set(['prj-a']),
    });
    expect(out).toEqual({ ok: false, code: 'NOT_FOUND' });
  });
  it('a non-SUCCEEDED run names its status at its request path', () => {
    const [r] = runs();
    if (!r) throw new Error('x');
    const failed = { ...r, status: 'FAILED' } as Run;
    const out = checkRunItems({
      requestProjectId: r.projectId,
      requested: [{ path: '/baselineRunId', runId: r.runId }],
      items: new Map([[r.runId, failed]]),
      visibleProjectIds: new Set([r.projectId]),
    });
    expect(out).toEqual({
      ok: false,
      code: 'VALIDATION_ERROR',
      fieldErrors: [
        { path: '/baselineRunId', code: 'RUN_NOT_SUCCEEDED', message: 'Run status is FAILED.' },
      ],
    });
  });
});
