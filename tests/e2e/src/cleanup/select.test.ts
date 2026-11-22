import { describe, expect, it } from 'vitest';
import { isOwnedProject, isResweepOwned, selectStrandedForSweep, selectSweep, WEEK_MS } from './select.js';
import { summarizeCleanup } from './summary.js';

const subs = new Set(['sub-1']);
const L = (name: string, createdBy = 'sub-1', createdAt = '2026-01-01T00:00:00Z') => ({ projectId: `prj-${name}`, name, createdBy, createdAt });
describe('cleanup select/summary', () => {
  it('ownership and sweep selection', () => {
    expect(isOwnedProject(L('e2e-r1-a'), 'e2e-r1', subs)).toBe(true);
    expect(isOwnedProject(L('e2e-r1-a', 'other'), 'e2e-r1', subs)).toBe(false);
    const now = Date.parse('2026-01-03T00:00:00Z');
    expect(selectSweep([L('e2e-x'), L('real'), L('e2e-y', 'sub-1', '2026-01-02T12:00:00Z')], now, subs).map((p) => p.name)).toEqual(['e2e-x']);
  });
  it('7-day window is closed', () => {
    const now = Date.parse('2026-02-01T00:00:00Z');
    const mk = (id: string, off: number) => ({ e2eRunId: id, endedAt: new Date(now - off).toISOString(), stranded: [{ projectId: 'prj-s', code: 'X', lastStatus: null }] });
    const r = selectStrandedForSweep([mk('a', WEEK_MS - 1000), mk('b', WEEK_MS), mk('c', WEEK_MS + 1000)], now);
    expect(r).toEqual([{ projectId: 'prj-s', sourceE2eRunIds: ['a', 'b'] }]);
  });
  it('re-sweep ownership and summary', () => {
    expect(isResweepOwned({ requestedBy: 'sub-9' }, L('e2e-x'), subs)).toEqual({ owned: false, code: 'E2E_SWEEP_NOT_OWNED' });
    const s = summarizeCleanup(['prj-a', 'prj-b'], ['prj-c'], [{ projectId: 'prj-a', kind: 'deleted' }, { projectId: 'prj-c', kind: 'not-owned' }]);
    expect(s.deleted).toBe(1);
    expect(s.stranded.map((x) => x.code)).toEqual(['E2E_CLEANUP_NOT_ATTEMPTED', 'E2E_SWEEP_NOT_OWNED']);
  });
});
