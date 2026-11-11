import { describe, expect, it, vi } from 'vitest';
import type { SharedViewState } from '../../../shared';
import { applyRouteRun, defaultView, resolveRunId, withRunId } from './route-run';

const RUN = 'run-local-42-d6864ce0';
const view = (extra: Partial<SharedViewState> = {}): SharedViewState => ({
  ...defaultView(),
  ...extra,
});

describe('resolveRunId', () => {
  it('prefers the search parameter', () => {
    expect(resolveRunId(`?runId=${RUN}`, { runId: 'run-other' })).toEqual({
      runId: RUN,
      source: 'search',
    });
  });

  it('falls back to map.view.runId', () => {
    expect(resolveRunId('', { runId: RUN })).toEqual({ runId: RUN, source: 'view' });
  });

  it('treats a bogus search parameter as none (PB-1)', () => {
    expect(resolveRunId('?runId=bogus', null)).toEqual({ runId: null, source: null });
  });
});

describe('applyRouteRun', () => {
  it('writes map.view.runId before returning a search run (15.1)', () => {
    const bus = { get: vi.fn(() => view()), set: vi.fn(() => true) };
    const nav = { replaceSearchRunId: vi.fn() };
    const id = applyRouteRun({ runId: RUN, source: 'search' }, bus, nav);
    expect(id).toBe(RUN);
    expect(bus.set).toHaveBeenCalledWith('map.view', withRunId(view(), RUN));
    expect(nav.replaceSearchRunId).not.toHaveBeenCalled();
  });

  it('writes the run from map.view into the search parameter with a replace (PB-14)', () => {
    const bus = { get: vi.fn(() => view({ runId: RUN })), set: vi.fn(() => true) };
    const nav = { replaceSearchRunId: vi.fn() };
    expect(applyRouteRun({ runId: RUN, source: 'view' }, bus, nav)).toBe(RUN);
    expect(nav.replaceSearchRunId).toHaveBeenCalledWith(RUN);
    expect(bus.set).not.toHaveBeenCalled();
  });

  it('gives noRun when there is no run (15.2)', () => {
    const bus = { get: vi.fn(() => null), set: vi.fn(() => true) };
    expect(
      applyRouteRun({ runId: null, source: null }, bus, { replaceSearchRunId: vi.fn() }),
    ).toBeNull();
  });
});
