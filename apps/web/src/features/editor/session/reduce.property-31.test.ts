// Feature: 2d-editor, Property 31: Demand and zone editing stay in their own slice
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { EditorEvent } from './events';
import { reduce } from './reduce';
import { fail, loadedWithZones, ok, testEnv } from '../testing/fixtures';

const zone = fc.constantFrom('zone-centro', 'zone-otay', 'zone-missing');
const edge = fc.constantFrom('F', 'E', 'L', 'nope');
const position = fc
  .tuple(
    fc.integer({ min: -1_170_100, max: -1_169_900 }),
    fc.integer({ min: 324_900, max: 325_100 }),
  )
  .map(([x, y]): [number, number] => [x / 1e4, y / 1e4]);

/** Zone and demand editing events, the results of their writes, and nothing else. */
const arbEvent = (token: number): fc.Arbitrary<EditorEvent> =>
  fc.oneof(
    fc.constant<EditorEvent>({ type: 'zoneDrawToggled' }),
    position.map((p): EditorEvent => ({ type: 'zoneVertexClicked', position: p })),
    fc.constant<EditorEvent>({ type: 'zoneDrawFinished' }),
    fc
      .tuple(zone, fc.string({ maxLength: 8 }))
      .map(([z, n]): EditorEvent => ({ type: 'zoneRenamed', zoneId: z, name: n })),
    fc
      .tuple(zone, fc.constantFrom('INTERNAL' as const, 'SURROUNDING' as const))
      .map(([z, k]): EditorEvent => ({ type: 'zoneKindSet', zoneId: z, kind: k })),
    fc.tuple(zone, fc.nat({ max: 5 })).map(([z, i]): EditorEvent => ({
      type: 'zoneVertexOp',
      zoneId: z,
      op: { kind: 'remove', index: i },
    })),
    fc.tuple(zone, fc.nat({ max: 5 }), position).map(([z, i, p]): EditorEvent => ({
      type: 'zoneVertexOp',
      zoneId: z,
      op: { kind: 'add', after: i, at: p },
    })),
    zone.map((z): EditorEvent => ({ type: 'zoneDeleted', zoneId: z })),
    fc
      .tuple(zone, edge)
      .map(([z, e]): EditorEvent => ({ type: 'zoneGatewayLinked', zoneId: z, edgeId: e })),
    fc
      .tuple(zone, edge)
      .map(([z, e]): EditorEvent => ({ type: 'zoneGatewayUnlinked', zoneId: z, edgeId: e })),
    fc.constant<EditorEvent>({ type: 'zoneSaveRequested' }),
    fc.constant<EditorEvent>({ type: 'zoneSaveRetry' }),
    fc
      .constantFrom(
        fail('VALIDATION_ERROR', { fieldErrors: [] }, 400),
        fail('SERVICE_UNAVAILABLE', { retryable: true }, 503),
      )
      .map((result): EditorEvent => ({ type: 'apiResult', tag: 'zoneSave', token, result })),
    fc.tuple(edge, zone, fc.boolean(), fc.boolean()).map(([e, z, source, sink]): EditorEvent => ({
      type: 'trafficInputSet',
      edgeId: e,
      zoneId: z,
      source,
      sink,
    })),
    fc.constant<EditorEvent>({ type: 'demandRowAdded' }),
    fc
      .constantFrom('row-0', 'row-1', 'row-9')
      .map((rowKey): EditorEvent => ({ type: 'demandRowRemoved', rowKey })),
    fc
      .tuple(fc.constantFrom('row-0', 'row-1'), fc.nat({ max: 500 }))
      .map(([rowKey, v]): EditorEvent => ({
        type: 'demandCellEdited',
        rowKey,
        patch: { vehiclesPerHour: v },
      })),
    fc.nat({ max: 1000 }).map((seed): EditorEvent => ({ type: 'demandSeed', seed })),
    fc.constant<EditorEvent>({
      type: 'demandTimeProfile',
      timeProfile: {
        timeWindow: { startSeconds: 25_200, endSeconds: 32_400 },
        sliceSeconds: 1800,
        sliceShares: [0.25, 0.25, 0.25, 0.25],
      },
    }),
    fc.constant<EditorEvent>({ type: 'demandBuildRequested' }),
    fc.constant<EditorEvent>({ type: 'demandBuildRetry' }),
    fc.constant<EditorEvent>({ type: 'demandBuildDismissed' }),
    fc
      .constantFrom(
        fail('ZONE_SET_NOT_READY'),
        fail('SERVICE_UNAVAILABLE', { retryable: true }, 503),
      )
      .map((result): EditorEvent => ({
        type: 'apiResult',
        tag: 'demandBuildCreate',
        token,
        result,
      })),
    fc.constant<EditorEvent>({
      type: 'apiResult',
      tag: 'switchRevisions',
      token,
      result: ok({ items: [] }),
    }),
  );

describe('Feature: 2d-editor', () => {
  it('Property 31: Demand and zone editing stay in their own slice (Validates: Requirements 20.18, 21.10, 22.26, 22.27, 22.34)', () => {
    const env = testEnv();
    const start = loadedWithZones(env);
    expect(start.zones.kind).toBe('ready');
    expect(start.demand.draft).not.toBeNull();
    fc.assert(
      fc.property(fc.array(arbEvent(start.loadToken), { maxLength: 25 }), (events) => {
        let state = start;
        for (const event of events) state = reduce(state, event, env).state;
        // Everything outside the two slices is the same object as before: the Working_Patch_Set,
        // the Edit_History, the loaded version, the save state, selection, preview and load.
        const ownSlices = new Set(['zones', 'demand', 'beforeUnloadRegistered', 'lastRunGate']);
        for (const key of Object.keys(start) as Array<keyof typeof start>) {
          if (ownSlices.has(key)) continue;
          expect(state[key], key).toBe(start[key]);
        }
        expect(state.lastRunGate).toEqual(start.lastRunGate);
      }),
    );
  });
});
