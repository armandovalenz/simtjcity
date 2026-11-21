// Task 9.16 (last example) and 13.1/13.2: the Effect_Runner performs effects, drops late responses
// and keeps the presigned URL out of logs and state.
import { must } from '../testing/fixtures';
import { describe, expect, it, vi } from 'vitest';
import { smallRoads } from '../testing/fixtures';
import { POLL_DUE_EVENT, createEffectRunner, type RunnerDeps } from './effect-runner';
import type { EditorEvent } from './events';

const CORRELATION = '3f1c8a52-7d0e-4b6a-9c1f-0a2b3c4d5e6f';

function deps(over: Partial<RunnerDeps> = {}): RunnerDeps & {
  announced: string[];
  logged: unknown[];
  gates: unknown[];
  views: unknown[];
  stored: Array<[string, string]>;
  timers: Array<() => void>;
  unload: boolean[];
} {
  const announced: string[] = [];
  const logged: unknown[] = [];
  const gates: unknown[] = [];
  const views: unknown[] = [];
  const stored: Array<[string, string]> = [];
  const timers: Array<() => void> = [];
  const unload: boolean[] = [];
  return {
    announced,
    logged,
    gates,
    views,
    stored,
    timers,
    unload,
    send: vi.fn(() =>
      Promise.resolve({ ok: true, status: 200, data: {}, correlationId: CORRELATION }),
    ) as never,
    fetchFn: vi.fn(() => Promise.resolve(new Response('{}'))),
    translate: ((key: string) => key) as never,
    announce: (m) => announced.push(m),
    log: (e) => logged.push(e),
    setRunGate: (g) => gates.push(g),
    setMapView: (v) => views.push(v),
    storage: { setItem: (k, v) => stored.push([k, v]) },
    cameraKey: () => 'simtj.editor.camera.prj-a.area-b',
    now: () => 0,
    currentToken: () => 1,
    navigate: vi.fn(),
    setBeforeUnload: (r) => unload.push(r),
    fitFeatures: vi.fn(),
    restoreCamera: vi.fn(),
    schedule: (fn) => {
      timers.push(fn);
      return () => undefined;
    },
    newCorrelationId: () => CORRELATION,
    ...over,
  };
}

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

describe('Feature: 2d-editor Effect_Runner (Requirements 1.6, 6.5, 13.1 to 13.3, 15.13)', () => {
  it('sends an API effect with its idempotency key and reports the result under the same token', async () => {
    const d = deps();
    const events: EditorEvent[] = [];
    createEffectRunner(d).run(
      [
        {
          kind: 'api',
          tag: 'save',
          endpoint: 'versions.create',
          params: { projectId: 'prj-a', scenarioId: 'scn-a' },
          body: { x: 1 },
          idempotencyKey: 'key-1',
          token: 1,
          correlationId: CORRELATION,
        },
      ],
      (e) => events.push(e),
    );
    await flush();
    expect(d.send).toHaveBeenCalledWith(expect.objectContaining({ id: 'versions.create' }), {
      params: { projectId: 'prj-a', scenarioId: 'scn-a' },
      body: { x: 1 },
      idempotencyKey: 'key-1',
      correlationId: CORRELATION,
    });
    expect(events).toMatchObject([{ type: 'apiResult', tag: 'save', token: 1 }]);
  });

  it('drops a response that arrives under an old load token', async () => {
    let token = 1;
    const d = deps({ currentToken: () => token });
    const events: EditorEvent[] = [];
    createEffectRunner(d).run(
      [
        {
          kind: 'api',
          tag: 'scenario',
          endpoint: 'scenarios.get',
          params: { projectId: 'prj-a', scenarioId: 'scn-a' },
          token: 1,
        },
      ],
      (e) => events.push(e),
    );
    token = 2;
    await flush();
    expect(events).toEqual([]);
  });

  it('drops responses after dispose', async () => {
    const d = deps();
    const events: EditorEvent[] = [];
    const runner = createEffectRunner(d);
    runner.run(
      [
        {
          kind: 'api',
          tag: 'scenario',
          endpoint: 'scenarios.get',
          params: { projectId: 'prj-a', scenarioId: 'scn-a' },
          token: 1,
        },
      ],
      (e) => events.push(e),
    );
    runner.dispose();
    await flush();
    expect(events).toEqual([]);
  });

  it('fetches a presigned artifact with no credentials and parses it against the roads schema', async () => {
    const roads = smallRoads();
    const fetchFn = vi.fn(() =>
      Promise.resolve(new Response(JSON.stringify(roads))),
    ) as unknown as typeof fetch;
    const d = deps({ fetchFn });
    const events: EditorEvent[] = [];
    createEffectRunner(d).run(
      [
        {
          kind: 'fetchArtifact',
          role: 'roads',
          url: 'https://s3.example.invalid/roads?sig=secret',
          token: 1,
          correlationId: CORRELATION,
        },
      ],
      (e) => events.push(e),
    );
    await flush();
    expect(fetchFn).toHaveBeenCalledWith('https://s3.example.invalid/roads?sig=secret', {
      credentials: 'omit',
      method: 'GET',
    });
    expect(events[0]).toMatchObject({
      type: 'artifactResult',
      role: 'roads',
      outcome: { ok: true },
    });
    expect(JSON.stringify([d.logged, events])).not.toContain('sig=secret');
  });

  it.each([
    ['roads', { not: 'roads' }],
    ['networkIdIndex', { edgeIds: [] }],
    ['featureIndex', []],
    ['interventions', { operations: 'x' }],
  ] as const)(
    'an artifact that fails its contract (%s) is a VALIDATION_ERROR with the load correlationId',
    async (role, body) => {
      const fetchFn = vi.fn(() =>
        Promise.resolve(new Response(JSON.stringify(body))),
      ) as unknown as typeof fetch;
      const events: EditorEvent[] = [];
      createEffectRunner(deps({ fetchFn })).run(
        [
          {
            kind: 'fetchArtifact',
            role,
            url: 'https://s3.example.invalid/x',
            token: 1,
            correlationId: CORRELATION,
          },
        ],
        (e) => events.push(e),
      );
      await flush();
      expect(events[0]).toMatchObject({
        outcome: {
          ok: false,
          error: { envelope: { code: 'VALIDATION_ERROR', correlationId: CORRELATION } },
        },
      });
    },
  );

  it('a fetch that throws or answers non-2xx is a retryable SERVICE_UNAVAILABLE', async () => {
    for (const fetchFn of [
      vi.fn(() => Promise.reject(new Error('offline'))),
      vi.fn(() => Promise.resolve(new Response('no', { status: 403 }))),
    ]) {
      const events: EditorEvent[] = [];
      createEffectRunner(deps({ fetchFn: fetchFn })).run(
        [
          {
            kind: 'fetchArtifact',
            role: 'roads',
            url: 'https://s3.example.invalid/x',
            token: 1,
            correlationId: CORRELATION,
          },
        ],
        (e) => events.push(e),
      );
      await flush();
      expect(events[0]).toMatchObject({
        outcome: {
          ok: false,
          error: { envelope: { code: 'SERVICE_UNAVAILABLE', retryable: true } },
        },
      });
    }
  });

  it('announces translated text, publishes the run gate and the log entry with the closed key set', () => {
    const d = deps();
    createEffectRunner(d).run(
      [
        { kind: 'announce', key: 'editor.select.none' },
        { kind: 'busRunGate', gate: { visible: false, enabled: false } },
        {
          kind: 'log',
          entry: { event: 'editor.edit', operationCount: 2, ...({ patchSet: 'x' } as object) },
        },
        { kind: 'beforeUnload', register: true },
        { kind: 'navigate', search: 'scenarioId=scn-a' },
        { kind: 'fitFeatures', ids: ['E'] },
      ],
      () => undefined,
    );
    expect(d.announced).toEqual(['editor.select.none']);
    expect(d.gates).toEqual([{ visible: false, enabled: false }]);
    expect(d.logged).toEqual([{ level: 'info', event: 'editor.edit', operationCount: 2 }]);
    expect(d.unload).toEqual([true]);
    expect(d.navigate).toHaveBeenCalledWith('scenarioId=scn-a');
    expect(d.fitFeatures).toHaveBeenCalledWith(['E']);
  });

  it('writes the camera at most every 500 ms with a trailing write, and publishes map.view', () => {
    let now = 0;
    const d = deps({ now: () => now });
    const runner = createEffectRunner(d);
    const view = (zoom: number) => ({
      center: [-117, 32.5] as [number, number],
      zoom,
      bearing: 0,
      pitch: 0,
    });
    runner.run(
      [
        {
          kind: 'busMapView',
          scenarioVersionId: 'v000001',
          selectedFeature: { kind: 'edge', id: 'E' },
        },
      ],
      () => undefined,
    );
    expect(d.views).toEqual([]); // no camera yet
    runner.run([{ kind: 'cameraWrite', view: view(10) }], () => undefined);
    now = 100;
    runner.run([{ kind: 'cameraWrite', view: view(11) }], () => undefined);
    expect(d.stored).toHaveLength(1);
    expect(d.views.at(-1)).toMatchObject({
      zoom: 11,
      scenarioVersionId: 'v000001',
      selectedFeature: { kind: 'edge', id: 'E' },
    });
    now = 600;
    d.timers.at(-1)?.();
    expect(d.stored).toHaveLength(2);
    expect(JSON.parse(must(d.stored[1])[1])).toMatchObject({ zoom: 11 });
  });
});

describe('Effect_Runner polls (scenario-setup-ux)', () => {
  it('keeps one pending poll per tag, so a demand build poll never cancels a study area poll', () => {
    const cancelled: string[] = [];
    const fired: EditorEvent[] = [];
    const timers: Array<{ fn: () => void; ms: number; id: number }> = [];
    let next = 0;
    const d = deps({
      schedule: (fn, ms) => {
        const id = (next += 1);
        timers.push({ fn, ms, id });
        return () => {
          cancelled.push(String(id));
        };
      },
    });
    const runner = createEffectRunner(d);
    const dispatch = (e: EditorEvent): void => {
      fired.push(e);
    };
    runner.run(
      [
        { kind: 'pollSchedule', tag: 'areaPoll', delayMs: 2000 },
        { kind: 'pollSchedule', tag: 'demandBuildPoll', delayMs: 1500 },
      ],
      dispatch,
    );
    expect(cancelled).toEqual([]);
    for (const timer of timers) timer.fn();
    expect(fired.map((e) => e.type)).toEqual(['studyAreaPollDue', 'demandBuildPollDue']);
    // Rescheduling one tag cancels only that tag; pollStop with a tag stops only it.
    runner.run([{ kind: 'pollSchedule', tag: 'demandBuildPoll', delayMs: 2000 }], dispatch);
    runner.run([{ kind: 'pollSchedule', tag: 'demandBuildPoll', delayMs: 2000 }], dispatch);
    expect(cancelled).toEqual(['3']);
    runner.run([{ kind: 'pollStop', tag: 'demandBuildPoll' }], dispatch);
    expect(cancelled).toEqual(['3', '4']);
  });

  it('maps each poll tag to its due event explicitly; study area polls stop by their own tag', () => {
    expect(POLL_DUE_EVENT).toEqual({
      areaPoll: { type: 'studyAreaPollDue' },
      demandBuildPoll: { type: 'demandBuildPollDue' },
    });
    const timers: Array<{ fn: () => void; cancelled: boolean }> = [];
    const d = deps({
      schedule: (fn) => {
        const t = { fn, cancelled: false };
        timers.push(t);
        return () => {
          t.cancelled = true;
        };
      },
    });
    const runner = createEffectRunner(d);
    const fired: EditorEvent[] = [];
    const dispatch = (e: EditorEvent): void => {
      fired.push(e);
    };
    runner.run(
      [
        { kind: 'pollSchedule', tag: 'areaPoll', delayMs: 2000 },
        { kind: 'pollSchedule', tag: 'demandBuildPoll', delayMs: 2000 },
        { kind: 'pollStop', tag: 'areaPoll' },
      ],
      dispatch,
    );
    expect(timers.map((t) => t.cancelled)).toEqual([true, false]);
    for (const t of timers) if (!t.cancelled) t.fn();
    expect(fired).toEqual([{ type: 'demandBuildPollDue' }]);
  });
});
