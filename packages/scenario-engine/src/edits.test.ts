// Feature: 2d-editor, task 4.9: applyEdit examples (ED-2 mapping table, opId reuse, base-equal removal).
import { type Operation, type PatchSet } from '@simtj/contracts';
import { describe, expect, it } from 'vitest';
import { applyEdit, type EditAction } from './edits.js';
import { counterOpIds, emptyPatchSetFor, smallNetworkContext } from './testing/index.js';

const ctx = smallNetworkContext();

function run(current: PatchSet, ...actions: EditAction[]): PatchSet {
  const ids = counterOpIds('u');
  let state = current;
  for (const action of actions) {
    const result = applyEdit(ctx, state, action, ids);
    if (!result.ok) throw new Error(`unexpected rejection ${result.reason} for ${action.kind}`);
    state = result.patchSet;
  }
  return state;
}

const ops = (p: PatchSet): Operation[] => p.operations;
const empty = emptyPatchSetFor(ctx);

describe('Feature: 2d-editor applyEdit', () => {
  it('ED-2: reverse on a base ONE_WAY_FORWARD edge records REVERSE_DIRECTION, and again removes it', () => {
    const once = run(empty, { kind: 'reverseDirection', edgeId: 'L' });
    expect(ops(once)).toEqual([{ opId: 'op-u1', type: 'REVERSE_DIRECTION', edgeId: 'L' }]);
    expect(ops(run(once, { kind: 'reverseDirection', edgeId: 'L' }))).toEqual([]);
  });

  it('ED-2: reverse on a base TWO_WAY edge that is now one-way records SET_EDGE_DIRECTION and keeps the opId', () => {
    const forward = run(empty, { kind: 'setDirection', edgeId: 'E', direction: 'ONE_WAY_FORWARD' });
    const reversed = run(forward, { kind: 'reverseDirection', edgeId: 'E' });
    expect(ops(reversed)).toEqual([
      { opId: 'op-u1', type: 'SET_EDGE_DIRECTION', edgeId: 'E', direction: 'ONE_WAY_REVERSE' },
    ]);
    const back = run(reversed, { kind: 'reverseDirection', edgeId: 'E' });
    expect(ops(back)).toEqual([
      { opId: 'op-u1', type: 'SET_EDGE_DIRECTION', edgeId: 'E', direction: 'ONE_WAY_FORWARD' },
    ]);
  });

  it('ED-2: a target equal to the base removes the direction operation', () => {
    const reverse = run(empty, { kind: 'setDirection', edgeId: 'L', direction: 'ONE_WAY_REVERSE' });
    expect(ops(run(reverse, { kind: 'reverseDirection', edgeId: 'L' }))).toEqual([]);
    const oneWay = run(empty, { kind: 'setDirection', edgeId: 'E', direction: 'ONE_WAY_REVERSE' });
    expect(ops(run(oneWay, { kind: 'setDirection', edgeId: 'E', direction: 'TWO_WAY' }))).toEqual(
      [],
    );
  });

  it('rejects reversing a two-way edge, in the base or after SET_EDGE_DIRECTION TWO_WAY', () => {
    expect(
      applyEdit(ctx, empty, { kind: 'reverseDirection', edgeId: 'E' }, counterOpIds()),
    ).toEqual({ ok: false, reason: 'TWO_WAY_NOT_REVERSIBLE' });
    const twoWayLone = run(empty, { kind: 'setDirection', edgeId: 'L', direction: 'TWO_WAY' });
    expect(
      applyEdit(ctx, twoWayLone, { kind: 'reverseDirection', edgeId: 'L' }, counterOpIds()),
    ).toEqual({ ok: false, reason: 'TWO_WAY_NOT_REVERSIBLE' });
  });

  it('rejects a twin edge and an unknown edge', () => {
    expect(
      applyEdit(
        ctx,
        empty,
        { kind: 'setDirection', edgeId: '-E', direction: 'ONE_WAY_FORWARD' },
        counterOpIds(),
      ),
    ).toEqual({ ok: false, reason: 'NOT_CANONICAL' });
    expect(
      applyEdit(ctx, empty, { kind: 'reverseDirection', edgeId: 'ghost' }, counterOpIds()),
    ).toEqual({ ok: false, reason: 'UNKNOWN_TARGET' });
  });

  it('replacing a signal phase keeps its opId; a duration equal to the base removes the operation', () => {
    const first = run(empty, {
      kind: 'setSignalPhase',
      junctionId: 'b',
      phaseId: 'phase-0',
      durationSeconds: 35,
    });
    const second = run(first, {
      kind: 'setSignalPhase',
      junctionId: 'b',
      phaseId: 'phase-0',
      durationSeconds: 40,
    });
    expect(ops(second)).toEqual([
      {
        opId: 'op-u1',
        type: 'SET_SIGNAL_PHASE',
        junctionId: 'b',
        phaseId: 'phase-0',
        durationSeconds: 40,
      },
    ]);
    expect(
      ops(
        run(second, {
          kind: 'setSignalPhase',
          junctionId: 'b',
          phaseId: 'phase-0',
          durationSeconds: 20,
        }),
      ),
    ).toEqual([]);
  });

  it.each([0, 301, 20.5, Number.NaN])('rejects signal duration %s', (durationSeconds) => {
    expect(
      applyEdit(
        ctx,
        empty,
        { kind: 'setSignalPhase', junctionId: 'b', phaseId: 'phase-0', durationSeconds },
        counterOpIds(),
      ),
    ).toEqual({ ok: false, reason: 'DURATION_OUT_OF_RANGE' });
  });

  it('rejects a signal edit at an unsignalized junction or an unknown phase', () => {
    for (const [junctionId, phaseId] of [
      ['a', 'phase-0'],
      ['b', 'phase-9'],
      ['ghost', 'phase-0'],
    ] as const) {
      expect(
        applyEdit(
          ctx,
          empty,
          { kind: 'setSignalPhase', junctionId, phaseId, durationSeconds: 10 },
          counterOpIds(),
        ),
      ).toEqual({ ok: false, reason: 'UNKNOWN_TARGET' });
    }
  });

  it('editing a base route records UPSERT_TRANSIT_ROUTE, and restoring it removes the operation', () => {
    const edited = run(empty, {
      kind: 'upsertRoute',
      route: { routeId: 'osm-route-1', stopIds: ['stop-a', 'stop-b'], headwayMinutes: 5 },
    });
    expect(ops(edited)).toEqual([
      {
        opId: 'op-u1',
        type: 'UPSERT_TRANSIT_ROUTE',
        routeId: 'osm-route-1',
        mode: 'BUS',
        stopIds: ['stop-a', 'stop-b'],
        headwayMinutes: 5,
      },
    ]);
    expect(
      ops(
        run(edited, {
          kind: 'upsertRoute',
          route: { routeId: 'osm-route-1', stopIds: ['stop-a', 'stop-b'], headwayMinutes: 10 },
        }),
      ),
    ).toEqual([]);
  });

  it('rejects routes with too few or repeated stops and out-of-range headways', () => {
    const attempt = (stopIds: string[], headwayMinutes: number) =>
      applyEdit(
        ctx,
        empty,
        { kind: 'upsertRoute', route: { routeId: 'route-abcd1234', stopIds, headwayMinutes } },
        counterOpIds(),
      );
    expect(attempt(['stop-a'], 10)).toEqual({ ok: false, reason: 'TOO_FEW_STOPS' });
    expect(attempt(['stop-a', 'stop-a'], 10)).toEqual({ ok: false, reason: 'DUPLICATE_STOP' });
    expect(attempt(['stop-a', 'stop-b'], 0)).toEqual({ ok: false, reason: 'HEADWAY_OUT_OF_RANGE' });
    expect(attempt(['stop-a', 'stop-b'], 121)).toEqual({
      ok: false,
      reason: 'HEADWAY_OUT_OF_RANGE',
    });
    expect(attempt(['stop-a', 'stop-ghost'], 10)).toEqual({ ok: false, reason: 'UNKNOWN_TARGET' });
  });

  it('removing a base route records REMOVE_TRANSIT_ROUTE once; removing an unknown route is rejected', () => {
    const removed = run(empty, { kind: 'removeRoute', routeId: 'osm-route-1' });
    expect(ops(removed)).toEqual([
      { opId: 'op-u1', type: 'REMOVE_TRANSIT_ROUTE', routeId: 'osm-route-1' },
    ]);
    const again = applyEdit(
      ctx,
      removed,
      { kind: 'removeRoute', routeId: 'osm-route-1' },
      counterOpIds(),
    );
    expect(again).toMatchObject({ ok: true, changed: false });
    expect(
      applyEdit(ctx, empty, { kind: 'removeRoute', routeId: 'route-nosuch00' }, counterOpIds()),
    ).toEqual({ ok: false, reason: 'UNKNOWN_TARGET' });
  });

  it('reports changed: false for an edit that equals the current state', () => {
    const result = applyEdit(
      ctx,
      empty,
      { kind: 'setDirection', edgeId: 'E', direction: 'TWO_WAY' },
      counterOpIds(),
    );
    expect(result).toMatchObject({ ok: true, changed: false });
  });

  it('rejects an edit that would exceed the operation limit but allows replacing one', () => {
    const filler = Array.from({ length: 199 }, (_, i) => ({
      opId: `op-x${String(i)}`,
      type: 'REMOVE_TRANSIT_ROUTE' as const,
      routeId: `route-full${String(i).padStart(4, '0')}`,
    }));
    const full: PatchSet = {
      ...empty,
      operations: [...filler, { opId: 'op-L', type: 'REVERSE_DIRECTION', edgeId: 'L' }],
    };
    expect(
      applyEdit(ctx, full, { kind: 'removeRoute', routeId: 'osm-route-1' }, counterOpIds()),
    ).toEqual({ ok: false, reason: 'TOO_MANY_OPERATIONS' });
    const replaced = applyEdit(
      ctx,
      full,
      { kind: 'setDirection', edgeId: 'L', direction: 'TWO_WAY' },
      counterOpIds(),
    );
    expect(replaced).toMatchObject({ ok: true, changed: true });
    if (replaced.ok) expect(replaced.patchSet.operations).toHaveLength(200);
  });
});
