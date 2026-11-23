// Pure model of the project runs list: batching and paging, merge/sort/dedupe, status to actions,
// permission hiding, filters and the polling stop conditions.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { ApiResult } from '../../shared/api/types';
import type { Page } from '../paged-list';
import {
  INITIAL_CURSOR,
  hasMore,
  isInProgress,
  loadBatch,
  mapWithConcurrency,
  mergeRuns,
  pickerRuns,
  filterRuns,
  refreshScenarios,
  replayHref,
  runActions,
  scenarioEditorHref,
  scenariosToPoll,
  shortRunId,
  shouldPoll,
  type Run,
  type RunStatus,
  type RunsLoaders,
  type Scenario,
} from './project-runs-model';

const STATUSES: readonly RunStatus[] = [
  'CREATED',
  'VALIDATING',
  'QUEUED',
  'PREPARING',
  'RUNNING',
  'FINALIZING',
  'SUCCEEDED',
  'FAILED',
  'CANCELLED',
];

const run = (id: string, scenarioId: string, createdAt: string, status: RunStatus = 'SUCCEEDED') =>
  ({ runId: id, scenarioId, scenarioVersionId: 'v000001', createdAt, status }) as unknown as Run;
const scenario = (id: string) => ({ scenarioId: id, name: `N ${id}` }) as unknown as Scenario;
const ok = <T>(data: T): ApiResult<T> => ({ ok: true, status: 200, data, correlationId: 'c' });
const fail = (): ApiResult<never> => ({
  ok: false,
  error: {
    envelope: { code: 'UNKNOWN', correlationId: 'c', retryable: false },
    status: 500,
    source: 'server',
  },
});

/** Scenario pages of `size`, runs per scenario in pages of `runPage`. */
function fakeLoaders(
  scenarios: readonly Scenario[],
  runsBy: Record<string, readonly Run[]>,
  size = 2,
  runPage = 2,
) {
  const calls = { scenarios: 0, runs: [] as string[], active: 0, maxActive: 0 };
  const loaders: RunsLoaders = {
    listScenarios: (cursor) => {
      calls.scenarios += 1;
      const start = cursor === null ? 0 : Number(cursor);
      const items = scenarios.slice(start, start + size);
      const next = start + size < scenarios.length ? String(start + size) : null;
      return Promise.resolve(ok<Page<Scenario>>({ items, nextCursor: next }));
    },
    listRuns: async (id, cursor) => {
      calls.runs.push(`${id}:${cursor ?? ''}`);
      calls.active += 1;
      calls.maxActive = Math.max(calls.maxActive, calls.active);
      await Promise.resolve();
      calls.active -= 1;
      const all = runsBy[id] ?? [];
      const start = cursor === null ? 0 : Number(cursor);
      const next = start + runPage < all.length ? String(start + runPage) : null;
      return ok<Page<Run>>({ items: all.slice(start, start + runPage), nextCursor: next });
    },
  };
  return { loaders, calls };
}

describe('runActions', () => {
  it.each(['CREATED', 'VALIDATING', 'QUEUED', 'PREPARING', 'RUNNING', 'FINALIZING'] as const)(
    '%s goes to the progress screen only',
    (status) => {
      expect(isInProgress(status)).toBe(true);
      expect(runActions(status, true)).toEqual(['watch']);
    },
  );
  it('SUCCEEDED offers 3D and 2D replay', () => {
    expect(runActions('SUCCEEDED', true)).toEqual(['replay3d', 'replay2d']);
  });
  it.each(['FAILED', 'CANCELLED'] as const)('%s offers details and never a replay', (status) => {
    expect(runActions(status, true)).toEqual(['details']);
  });
  it('hides every action without run.replay', () => {
    for (const status of STATUSES) expect(runActions(status, false)).toEqual([]);
  });
  it('Property: only SUCCEEDED ever offers a replay', () => {
    fc.assert(
      fc.property(fc.constantFrom(...STATUSES), fc.boolean(), (status, can) => {
        const kinds = runActions(status, can);
        const replay = kinds.some((k) => k === 'replay2d' || k === 'replay3d');
        expect(replay).toBe(can && status === 'SUCCEEDED');
      }),
    );
  });
});

describe('hrefs', () => {
  it('builds replay and editor links with encoded ids', () => {
    expect(replayHref('prj-1', 'run-a', '3d')).toBe('/projects/prj-1/playback?runId=run-a&view=3d');
    expect(replayHref('prj-1', 'run-a', '2d')).toBe('/projects/prj-1/playback?runId=run-a&view=2d');
    expect(scenarioEditorHref('prj-1', 'scn-a', 'v000002')).toBe(
      '/projects/prj-1/editor?scenarioId=scn-a&versionId=v000002',
    );
  });
  it('shortens long run ids only', () => {
    expect(shortRunId('run-abcdef123456789')).toBe('run-abcdef12…');
    expect(shortRunId('run-short')).toBe('run-short');
  });
});

describe('mergeRuns', () => {
  it('sorts newest first and dedupes by runId, the later read winning', () => {
    const merged = mergeRuns(
      [
        run('run-a', 's', '2026-01-01T00:00:00Z', 'RUNNING'),
        run('run-b', 's', '2026-01-03T00:00:00Z'),
      ],
      [
        run('run-a', 's', '2026-01-01T00:00:00Z', 'SUCCEEDED'),
        run('run-c', 's', '2026-01-02T00:00:00Z'),
      ],
    );
    expect(merged.map((r) => r.runId)).toEqual(['run-b', 'run-c', 'run-a']);
    expect(merged.find((r) => r.runId === 'run-a')?.status).toBe('SUCCEEDED');
  });
  it('Property: sorted, unique, and holds every id', () => {
    const arb = fc.array(
      fc.record({
        id: fc.integer({ min: 0, max: 20 }),
        day: fc.integer({ min: 1, max: 28 }),
      }),
      { maxLength: 30 },
    );
    fc.assert(
      fc.property(arb, arb, (a, b) => {
        const mk = (x: { id: number; day: number }) =>
          run(`run-${String(x.id)}`, 's', `2026-01-${String(x.day).padStart(2, '0')}T00:00:00Z`);
        const merged = mergeRuns(a.map(mk), b.map(mk));
        const ids = merged.map((r) => r.runId);
        expect(new Set(ids).size).toBe(ids.length);
        expect(new Set(ids)).toEqual(new Set([...a, ...b].map((x) => `run-${String(x.id)}`)));
        for (let i = 1; i < merged.length; i += 1) {
          expect((merged[i - 1] as Run).createdAt >= (merged[i] as Run).createdAt).toBe(true);
        }
      }),
    );
  });
});

describe('filters', () => {
  const runs = [
    run('run-1', 'scn-a', '2026-01-05T00:00:00Z', 'RUNNING'),
    run('run-2', 'scn-b', '2026-01-04T00:00:00Z', 'SUCCEEDED'),
    run('run-3', 'scn-a', '2026-01-03T00:00:00Z', 'FAILED'),
    run('run-4', 'scn-a', '2026-01-02T00:00:00Z', 'CANCELLED'),
  ];
  it('filters by status group and scenario', () => {
    const ids = (f: Parameters<typeof filterRuns>[1]) => filterRuns(runs, f).map((r) => r.runId);
    expect(ids({ status: 'all', scenarioId: null })).toHaveLength(4);
    expect(ids({ status: 'inProgress', scenarioId: null })).toEqual(['run-1']);
    expect(ids({ status: 'succeeded', scenarioId: null })).toEqual(['run-2']);
    expect(ids({ status: 'failed', scenarioId: null })).toEqual(['run-3', 'run-4']);
    expect(ids({ status: 'all', scenarioId: 'scn-b' })).toEqual(['run-2']);
    expect(ids({ status: 'failed', scenarioId: 'scn-b' })).toEqual([]);
  });
  it('the picker keeps running and succeeded runs', () => {
    expect(pickerRuns(runs).map((r) => r.runId)).toEqual(['run-1', 'run-2']);
  });
});

describe('polling conditions', () => {
  const running = [run('run-1', 'scn-b', 't', 'RUNNING'), run('run-2', 'scn-a', 't', 'QUEUED')];
  const done = [run('run-3', 'scn-a', 't', 'SUCCEEDED'), run('run-4', 'scn-a', 't', 'FAILED')];
  it('reads only scenarios with an in-progress run', () => {
    expect(scenariosToPoll([...running, ...done])).toEqual(['scn-a', 'scn-b']);
    expect(scenariosToPoll(done)).toEqual([]);
  });
  it('polls only while something runs and the tab is visible', () => {
    expect(shouldPoll(running, false)).toBe(true);
    expect(shouldPoll(running, true)).toBe(false);
    expect(shouldPoll(done, false)).toBe(false);
    expect(shouldPoll([], false)).toBe(false);
  });
  it('refreshScenarios returns null when any read fails', async () => {
    const { loaders } = fakeLoaders([], {});
    const bad: RunsLoaders = { ...loaders, listRuns: () => Promise.resolve(fail()) };
    expect(await refreshScenarios(bad, ['scn-a'])).toBeNull();
    const good = fakeLoaders([], { 'scn-a': [run('run-1', 'scn-a', 't')] });
    expect((await refreshScenarios(good.loaders, ['scn-a']))?.map((r) => r.runId)).toEqual([
      'run-1',
    ]);
  });
});

describe('mapWithConcurrency', () => {
  it('keeps order and never exceeds the limit', async () => {
    let active = 0;
    let max = 0;
    const out = await mapWithConcurrency([1, 2, 3, 4, 5, 6, 7], 3, async (n) => {
      active += 1;
      max = Math.max(max, active);
      await Promise.resolve();
      await Promise.resolve();
      active -= 1;
      return n * 2;
    });
    expect(out).toEqual([2, 4, 6, 8, 10, 12, 14]);
    expect(max).toBeLessThanOrEqual(3);
    expect(max).toBeGreaterThan(1);
  });
});

describe('loadBatch', () => {
  const scenarios = ['scn-a', 'scn-b', 'scn-c', 'scn-d', 'scn-e'].map(scenario);
  const runsBy = Object.fromEntries(
    scenarios.map((s, i) => [
      s.scenarioId,
      [1, 2, 3].map((n) =>
        run(
          `run-${String(i)}${String(n)}`,
          s.scenarioId,
          `2026-01-0${String(i + 1)}T0${String(n)}:00:00Z`,
        ),
      ),
    ]),
  );
  const limits = { scenarios: 3, runs: 7, concurrency: 2 };

  it('follows scenario and run cursors and merges newest first', async () => {
    const { loaders } = fakeLoaders(scenarios, runsBy);
    const result = await loadBatch(loaders, INITIAL_CURSOR, {
      scenarios: 50,
      runs: 200,
      concurrency: 4,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.runs).toHaveLength(15);
    expect(result.data.scenarios).toHaveLength(5);
    expect(result.data.runs[0]?.runId).toBe('run-43');
    expect(hasMore(result.data.cursor)).toBe(false);
  });

  it('stops at the batch caps and "Load more" reads the rest without duplicates', async () => {
    const { loaders, calls } = fakeLoaders(scenarios, runsBy);
    const first = await loadBatch(loaders, INITIAL_CURSOR, limits);
    if (!first.ok) throw new Error('first batch failed');
    expect(first.data.runs.length).toBeLessThanOrEqual(7 + 2);
    expect(hasMore(first.data.cursor)).toBe(true);
    let all = [...first.data.runs];
    let cursor = first.data.cursor;
    for (let i = 0; i < 10 && hasMore(cursor); i += 1) {
      const next = await loadBatch(loaders, cursor, limits);
      if (!next.ok) throw new Error('batch failed');
      all = mergeRuns(all, next.data.runs);
      cursor = next.data.cursor;
    }
    expect(all).toHaveLength(15);
    expect(new Set(all.map((r) => r.runId)).size).toBe(15);
    expect(calls.maxActive).toBeLessThanOrEqual(2);
  });

  it('fails the batch when a read fails, leaving the caller its old cursor', async () => {
    const { loaders } = fakeLoaders(scenarios, runsBy);
    const bad: RunsLoaders = {
      ...loaders,
      listRuns: (id, c, l) =>
        id === 'scn-b' ? Promise.resolve(fail()) : loaders.listRuns(id, c, l),
    };
    const result = await loadBatch(bad, INITIAL_CURSOR, limits);
    expect(result.ok).toBe(false);
    const scenariosFail: RunsLoaders = { ...loaders, listScenarios: () => Promise.resolve(fail()) };
    expect((await loadBatch(scenariosFail, INITIAL_CURSOR, limits)).ok).toBe(false);
  });

  it('an empty project has no runs and nothing more', async () => {
    const { loaders } = fakeLoaders([], {});
    const result = await loadBatch(loaders, INITIAL_CURSOR);
    expect(result.ok && result.data.runs).toEqual([]);
    expect(result.ok && hasMore(result.data.cursor)).toBe(false);
  });
});
