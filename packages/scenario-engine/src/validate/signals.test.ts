// Feature: 2d-editor, ED-3, A-30 (option B, 2026-11-29): a cycle that is already out of range in the
// network revision stays editable unless the patch set moves it further out.
import { CURRENT_SCHEMA_VERSION } from '@simtj/contracts';
import { describe, expect, it } from 'vitest';
import { smallNetworkContext } from '../testing/small-network.js';
import { validatePatchSet } from './index.js';
import { isGrandfatheredCycle } from './signals.js';
function run(basePhases: number[], newPhases: number[]) {
  const ctx = smallNetworkContext(basePhases);
  const operations = newPhases.flatMap((durationSeconds, i) =>
    durationSeconds === basePhases[i]
      ? []
      : [
          {
            opId: `op-${String(i + 1)}`,
            type: 'SET_SIGNAL_PHASE',
            junctionId: 'b',
            phaseId: `phase-${String(i)}`,
            durationSeconds,
          },
        ],
  );
  return validatePatchSet(
    {
      schemaVersion: CURRENT_SCHEMA_VERSION.PatchSet,
      baseNetworkRevisionId: ctx.networkRevisionId,
      operations,
    },
    ctx,
  );
}
describe('Feature: 2d-editor signal cycle bounds with an out-of-range base', () => {
  it('base 370 to 374 is an ERROR naming the new cycle, the original and the range', () => {
    const result = run([185, 185], [187, 187]);
    expect(result.valid).toBe(false);
    expect(result.issues).toMatchObject([
      {
        code: 'SIGNAL_CYCLE_OUT_OF_RANGE',
        severity: 'ERROR',
        affectedIds: ['b'],
        cycleSeconds: 374,
        baseCycleSeconds: 370,
      },
    ]);
    const message = result.issues[0]?.message ?? '';
    expect(message).toContain('374');
    expect(message).toContain('370');
    expect(message).toContain('30 to 300');
  });
  it('base 370 to 370 (another phase pair swapped) is a WARNING and stays valid', () => {
    const result = run([185, 185], [190, 180]);
    expect(result.valid).toBe(true);
    expect(result.issues).toMatchObject([
      {
        code: 'SIGNAL_CYCLE_STILL_OUT_OF_RANGE',
        severity: 'WARNING',
        affectedIds: ['b'],
        cycleSeconds: 370,
        baseCycleSeconds: 370,
      },
    ]);
  });
  it('base 370 to 360 is a WARNING and stays valid', () => {
    const result = run([185, 185], [180, 180]);
    expect(result.valid).toBe(true);
    expect(result.issues).toMatchObject([
      { code: 'SIGNAL_CYCLE_STILL_OUT_OF_RANGE', severity: 'WARNING', cycleSeconds: 360 },
    ]);
  });
  it('base 370 to 250 is OK with no issue', () => {
    expect(run([185, 185], [125, 125])).toEqual({ valid: true, issues: [], truncated: false });
  });
  it('base 200 to 310 is an ERROR without an original cycle', () => {
    const result = run([100, 100], [155, 155]);
    expect(result.valid).toBe(false);
    expect(result.issues).toHaveLength(1);
    expect(result.issues[0]).toMatchObject({
      code: 'SIGNAL_CYCLE_OUT_OF_RANGE',
      cycleSeconds: 310,
    });
    expect(result.issues[0]?.baseCycleSeconds).toBeUndefined();
    expect(result.issues[0]?.message).not.toContain('original');
  });
  it('base 20 to 25 is a WARNING and stays valid', () => {
    const result = run([10, 10], [12, 13]);
    expect(result.valid).toBe(true);
    expect(result.issues).toMatchObject([
      { code: 'SIGNAL_CYCLE_STILL_OUT_OF_RANGE', severity: 'WARNING', cycleSeconds: 25 },
    ]);
  });
  it('base 20 to 10 is an ERROR', () => {
    const result = run([10, 10], [5, 5]);
    expect(result.valid).toBe(false);
    expect(result.issues).toMatchObject([
      { code: 'SIGNAL_CYCLE_OUT_OF_RANGE', cycleSeconds: 10, baseCycleSeconds: 20 },
    ]);
  });
  it('base 20 to 40 is OK (the edit brings the cycle into range)', () => {
    expect(run([10, 10], [20, 20])).toEqual({ valid: true, issues: [], truncated: false });
  });
  it('isGrandfatheredCycle never grandfathers across sides or an in-range base', () => {
    expect(isGrandfatheredCycle(370, 20)).toBe(false);
    expect(isGrandfatheredCycle(20, 310)).toBe(false);
    expect(isGrandfatheredCycle(200, 310)).toBe(false);
    expect(isGrandfatheredCycle(40, 20)).toBe(false);
  });
});
