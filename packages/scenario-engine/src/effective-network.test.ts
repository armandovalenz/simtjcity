// Feature: 2d-editor, task 3.6: the Effective_Network, one example per operation type and arc rule.
import { CURRENT_SCHEMA_VERSION, type Operation, type PatchSet } from '@simtj/contracts';
import { describe, expect, it } from 'vitest';
import {
  applyPatchSet,
  arcsOf,
  baseEffectiveNetwork,
  effectiveNetworkKey,
} from './effective-network.js';
import type { NetworkContext } from './network-context.js';
import { smallNetworkContext } from './testing/small-network.js';

const patch = (operations: Operation[]): PatchSet => ({
  schemaVersion: CURRENT_SCHEMA_VERSION.PatchSet,
  baseNetworkRevisionId: 'net-unit-0001',
  operations,
});
const arcIds = (ctx: NetworkContext, p: PatchSet): string[] =>
  arcsOf(ctx, applyPatchSet(ctx, p)).map((a) => a.arcId);

describe('Feature: 2d-editor Effective_Network', () => {
  const ctx = smallNetworkContext();

  it('the empty patch set is the base network', () => {
    expect(effectiveNetworkKey(applyPatchSet(ctx, patch([])))).toBe(
      effectiveNetworkKey(baseEffectiveNetwork(ctx)),
    );
    expect(arcIds(ctx, patch([]))).toEqual(['-E', 'E', 'L']);
  });

  it('SET_EDGE_DIRECTION forward on a twin pair keeps only the canonical arc', () => {
    expect(
      arcIds(
        ctx,
        patch([
          { opId: 'op-1', type: 'SET_EDGE_DIRECTION', edgeId: 'E', direction: 'ONE_WAY_FORWARD' },
        ]),
      ),
    ).toEqual(['E', 'L']);
  });

  it('SET_EDGE_DIRECTION reverse on a twin pair keeps only the twin arc', () => {
    expect(
      arcIds(
        ctx,
        patch([
          { opId: 'op-1', type: 'SET_EDGE_DIRECTION', edgeId: 'E', direction: 'ONE_WAY_REVERSE' },
        ]),
      ),
    ).toEqual(['-E', 'L']);
  });

  it('REVERSE_DIRECTION on a lone edge gives a virtual reverse arc with its permissions', () => {
    const arcs = arcsOf(
      ctx,
      applyPatchSet(ctx, patch([{ opId: 'op-1', type: 'REVERSE_DIRECTION', edgeId: 'L' }])),
    );
    const virtual = arcs.find((a) => a.virtual);
    expect(virtual).toMatchObject({
      arcId: 'L~r',
      edgeId: 'L',
      from: 'c',
      to: 'b',
      allowsBus: true,
    });
    expect(arcs.some((a) => a.arcId === 'L')).toBe(false);
  });

  it('TWO_WAY on a lone edge gives the edge arc and a virtual arc', () => {
    expect(
      arcIds(
        ctx,
        patch([{ opId: 'op-1', type: 'SET_EDGE_DIRECTION', edgeId: 'L', direction: 'TWO_WAY' }]),
      ),
    ).toEqual(['-E', 'E', 'L', 'L~r'].sort());
  });

  it('SET_SIGNAL_PHASE changes one phase duration', () => {
    const eff = applyPatchSet(
      ctx,
      patch([
        {
          opId: 'op-1',
          type: 'SET_SIGNAL_PHASE',
          junctionId: 'b',
          phaseId: 'phase-1',
          durationSeconds: 45,
        },
      ]),
    );
    expect([...(eff.phaseDurations.get('b') ?? [])]).toEqual([
      ['phase-0', 20],
      ['phase-1', 45],
    ]);
  });

  it('UPSERT_TRANSIT_ROUTE inserts and replaces; REMOVE_TRANSIT_ROUTE deletes', () => {
    const added = applyPatchSet(
      ctx,
      patch([
        {
          opId: 'op-1',
          type: 'UPSERT_TRANSIT_ROUTE',
          routeId: 'route-new00000',
          mode: 'BUS',
          stopIds: ['stop-b', 'stop-a'],
          headwayMinutes: 5,
        },
      ]),
    );
    expect(added.transitRoutes.get('route-new00000')?.stopIds).toEqual(['stop-b', 'stop-a']);
    const replaced = applyPatchSet(
      ctx,
      patch([
        {
          opId: 'op-1',
          type: 'UPSERT_TRANSIT_ROUTE',
          routeId: 'osm-route-1',
          mode: 'BUS',
          stopIds: ['stop-a', 'stop-b'],
          headwayMinutes: 3,
        },
      ]),
    );
    expect(replaced.transitRoutes.get('osm-route-1')?.headwayMinutes).toBe(3);
    const removed = applyPatchSet(
      ctx,
      patch([{ opId: 'op-1', type: 'REMOVE_TRANSIT_ROUTE', routeId: 'osm-route-1' }]),
    );
    expect(removed.transitRoutes.size).toBe(0);
  });

  it('skips an operation whose target does not resolve', () => {
    const eff = applyPatchSet(
      ctx,
      patch([
        { opId: 'op-1', type: 'SET_EDGE_DIRECTION', edgeId: 'ghost', direction: 'TWO_WAY' },
        {
          opId: 'op-2',
          type: 'SET_SIGNAL_PHASE',
          junctionId: 'a',
          phaseId: 'phase-0',
          durationSeconds: 9,
        },
        { opId: 'op-3', type: 'SET_EDGE_DIRECTION', edgeId: '-E', direction: 'ONE_WAY_FORWARD' },
      ]),
    );
    expect(effectiveNetworkKey(eff)).toBe(effectiveNetworkKey(baseEffectiveNetwork(ctx)));
  });

  it('effectiveNetworkKey of two equal networks is identical and differs when a phase differs', () => {
    const a = applyPatchSet(ctx, patch([]));
    const b = applyPatchSet(ctx, patch([]));
    const c = applyPatchSet(
      ctx,
      patch([
        {
          opId: 'op-1',
          type: 'SET_SIGNAL_PHASE',
          junctionId: 'b',
          phaseId: 'phase-0',
          durationSeconds: 21,
        },
      ]),
    );
    expect(effectiveNetworkKey(a)).toBe(effectiveNetworkKey(b));
    expect(effectiveNetworkKey(a)).not.toBe(effectiveNetworkKey(c));
  });
});
