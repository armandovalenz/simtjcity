// Feature: 2d-editor, task 5.13: one invalid patch set per issue code on the Zona Río reference
// network (fixtures/zona-rio/reference/), each with its valid counterpart.
import { CURRENT_SCHEMA_VERSION } from '@simtj/contracts';
import type { RoadsFeatureCollection } from '@simtj/geospatial';
import { beforeAll, describe, expect, it } from 'vitest';
import { buildNetworkContext, type EdgeInfo, type NetworkContext } from '../network-context.js';
import { indexOf } from '../testing/network.js';
import {
  referenceArcs,
  referenceDirections,
  referenceRoutable,
  vehicleDegrees,
} from '../testing/reference-model.js';
import { loadZonaRioArtifacts } from '../testing/zona-rio.js';
import { validatePatchSet } from './index.js';

type Op = Record<string, unknown>;

let roads: RoadsFeatureCollection;
let ctx: NetworkContext;

const build = (source: RoadsFeatureCollection): NetworkContext => {
  const built = buildNetworkContext(indexOf(source), source);
  if (!built.ok) throw new Error('fixture context did not build');
  return built.context;
};
const patch = (context: NetworkContext, operations: Op[]) => ({
  schemaVersion: CURRENT_SCHEMA_VERSION.PatchSet,
  baseNetworkRevisionId: context.networkRevisionId,
  operations,
});
const canonical = (context: NetworkContext): EdgeInfo[] =>
  [...context.edges.values()].filter((e) => e.canonicalEdgeId === e.edgeId);
const lone = (context: NetworkContext): EdgeInfo[] =>
  canonical(context).filter((e) => e.twinEdgeId === null && !context.edges.has(`-${e.edgeId}`));
const signalized = (context: NetworkContext) =>
  [...context.junctions.values()].filter((j) => j.signalized && j.phases.length >= 2);

beforeAll(() => {
  ({ roads } = loadZonaRioArtifacts());
  ctx = build(roads);
});

describe('Feature: 2d-editor validatePatchSet on the Zona Río reference network', () => {
  it('accepts the empty patch set', () => {
    expect(validatePatchSet(patch(ctx, []), ctx)).toEqual({
      valid: true,
      issues: [],
      truncated: false,
    });
  });

  it('VALIDATION_ERROR: a route with one stop names its routeId', () => {
    const result = validatePatchSet(
      patch(ctx, [
        {
          opId: 'op-1',
          type: 'UPSERT_TRANSIT_ROUTE',
          routeId: 'route-oneStop0'.toLowerCase(),
          mode: 'BUS',
          stopIds: ['s1'],
          headwayMinutes: 10,
        },
      ]),
      ctx,
    );
    expect(result.valid).toBe(false);
    expect(result.issues).toMatchObject([
      { code: 'VALIDATION_ERROR', opId: 'op-1', affectedIds: ['route-onestop0'] },
    ]);
  });

  it('NETWORK_REVISION_MISMATCH: reported alone with both IDs', () => {
    const result = validatePatchSet(
      {
        ...patch(ctx, [{ opId: 'op-1', type: 'REVERSE_DIRECTION', edgeId: 'ghost' }]),
        baseNetworkRevisionId: 'net-other-0002',
      },
      ctx,
    );
    expect(result.issues).toHaveLength(1);
    expect(result.issues[0]).toMatchObject({ code: 'NETWORK_REVISION_MISMATCH', affectedIds: [] });
    expect(result.issues[0]?.message).toContain('net-other-0002');
    expect(result.issues[0]?.message).toContain(ctx.networkRevisionId);
  });

  it('UNKNOWN_REFERENCE: an unknown edge yields one issue, not a cascade', () => {
    const result = validatePatchSet(
      patch(ctx, [{ opId: 'op-1', type: 'REVERSE_DIRECTION', edgeId: 'ghost-edge' }]),
      ctx,
    );
    expect(result.issues).toMatchObject([
      { code: 'UNKNOWN_REFERENCE', opId: 'op-1', affectedIds: ['ghost-edge'] },
    ]);
  });

  it('UNKNOWN_REFERENCE: unknown phase of a signalized junction', () => {
    const junction = signalized(ctx)[0];
    expect(junction).toBeDefined();
    const result = validatePatchSet(
      patch(ctx, [
        {
          opId: 'op-1',
          type: 'SET_SIGNAL_PHASE',
          junctionId: junction?.junctionId,
          phaseId: 'ghost-phase',
          durationSeconds: 20,
        },
      ]),
      ctx,
    );
    expect(result.issues).toMatchObject([
      { code: 'UNKNOWN_REFERENCE', affectedIds: ['ghost-phase'] },
    ]);
  });

  it('INVALID_OPERATION_TARGET: signal on an unsignalized junction, reverse on a two-way edge, direction on a twin', () => {
    const plain = [...ctx.junctions.values()].find((j) => !j.signalized);
    const twoWay = canonical(ctx).find((e) => e.baseDirection === 'TWO_WAY');
    const twinSide = [...ctx.edges.values()].find((e) => e.canonicalEdgeId !== e.edgeId);
    if (plain === undefined || twoWay === undefined || twinSide === undefined)
      throw new Error('fixture lacks a case');
    const cases: Array<[Op, string]> = [
      [
        {
          opId: 'op-1',
          type: 'SET_SIGNAL_PHASE',
          junctionId: plain.junctionId,
          phaseId: 'phase-0',
          durationSeconds: 20,
        },
        plain.junctionId,
      ],
      [{ opId: 'op-1', type: 'REVERSE_DIRECTION', edgeId: twoWay.edgeId }, twoWay.edgeId],
      [
        {
          opId: 'op-1',
          type: 'SET_EDGE_DIRECTION',
          edgeId: twinSide.edgeId,
          direction: 'ONE_WAY_FORWARD',
        },
        twinSide.edgeId,
      ],
    ];
    for (const [op, id] of cases) {
      expect(validatePatchSet(patch(ctx, [op]), ctx).issues).toMatchObject([
        { code: 'INVALID_OPERATION_TARGET', opId: 'op-1', affectedIds: [id] },
      ]);
    }
    const valid = lone(ctx)[0];
    expect(valid).toBeDefined();
    expect(
      validatePatchSet(
        patch(ctx, [
          { opId: 'op-1', type: 'SET_EDGE_DIRECTION', edgeId: valid?.edgeId, direction: 'TWO_WAY' },
        ]),
        ctx,
      ).issues.map((i) => i.code),
    ).toEqual(['TRIPS_MAY_REROUTE']);
  });

  it('10.10: TWO_WAY on a lone edge E while a non-twin -E exists is INVALID_OPERATION_TARGET [E, -E]', () => {
    const edge = lone(ctx).find((e) => !e.edgeId.startsWith('-'));
    if (edge === undefined) throw new Error('fixture has a lone edge');
    const feature = roads.features.find((f) => f.id === edge.edgeId);
    if (feature === undefined || feature.properties.kind !== 'edge')
      throw new Error('edge feature');
    const decoyRoads: RoadsFeatureCollection = {
      ...roads,
      features: [...roads.features, { ...structuredClone(feature), id: `-${edge.edgeId}` }],
    };
    const decoyCtx = build(decoyRoads);
    const result = validatePatchSet(
      patch(decoyCtx, [
        { opId: 'op-1', type: 'SET_EDGE_DIRECTION', edgeId: edge.edgeId, direction: 'TWO_WAY' },
      ]),
      decoyCtx,
    );
    expect(result.issues).toMatchObject([
      {
        code: 'INVALID_OPERATION_TARGET',
        opId: 'op-1',
        affectedIds: [edge.edgeId, `-${edge.edgeId}`],
      },
    ]);
    // Without the decoy the same operation is fine.
    expect(
      validatePatchSet(
        patch(ctx, [
          { opId: 'op-1', type: 'SET_EDGE_DIRECTION', edgeId: edge.edgeId, direction: 'TWO_WAY' },
        ]),
        ctx,
      ).valid,
    ).toBe(true);
  });

  it('10.11: a signal edit at an end junction of a changed edge gives exactly one CONFLICTING_OPERATIONS', () => {
    const pair = lone(ctx)
      .map((edge) => ({
        edge,
        junction: [edge.fromJunctionId, edge.toJunctionId]
          .map((id) => ctx.junctions.get(id))
          .find((j) => j?.signalized === true && j.phases.length > 0),
      }))
      .find((candidate) => candidate.junction !== undefined);
    if (pair?.junction === undefined) throw new Error('fixture has a signalized end junction');
    const { edge, junction } = pair;
    const signal = {
      opId: 'op-sig',
      type: 'SET_SIGNAL_PHASE',
      junctionId: junction.junctionId,
      phaseId: junction.phases[0]?.phaseId,
      durationSeconds: 37,
    };
    const reverse = { opId: 'op-dir', type: 'REVERSE_DIRECTION', edgeId: edge.edgeId };
    const result = validatePatchSet(patch(ctx, [reverse, signal]), ctx);
    expect(result.valid).toBe(false);
    expect(result.issues).toHaveLength(1);
    expect(result.issues[0]).toMatchObject({
      code: 'CONFLICTING_OPERATIONS',
      opId: 'op-sig',
      relatedOpIds: ['op-dir'],
      affectedIds: [junction.junctionId, edge.edgeId],
    });
    expect(result.issues[0]?.message).toContain('op-sig');
    expect(result.issues[0]?.message).toContain('op-dir');

    // Counterpart: the direction operation is on an edge that does not touch the junction.
    const far = lone(ctx).find(
      (e) => e.fromJunctionId !== junction.junctionId && e.toJunctionId !== junction.junctionId,
    );
    const apart = validatePatchSet(
      patch(ctx, [{ opId: 'op-dir', type: 'REVERSE_DIRECTION', edgeId: far?.edgeId }, signal]),
      ctx,
    );
    expect(apart.issues.some((i) => i.code === 'CONFLICTING_OPERATIONS')).toBe(false);
  });

  it('SIGNAL_CYCLE_OUT_OF_RANGE: every phase at 1 second', () => {
    const junction = signalized(ctx).find((j) => j.phases.length < 30);
    if (junction === undefined) throw new Error('fixture has a signalized junction');
    const operations = junction.phases.map((phase, i) => ({
      opId: `op-${String(i)}`,
      type: 'SET_SIGNAL_PHASE',
      junctionId: junction.junctionId,
      phaseId: phase.phaseId,
      durationSeconds: 1,
    }));
    expect(validatePatchSet(patch(ctx, operations), ctx).issues).toMatchObject([
      { code: 'SIGNAL_CYCLE_OUT_OF_RANGE', affectedIds: [junction.junctionId] },
    ]);
    // Counterpart: the base phases give a cycle in range.
    const same = junction.phases.map((phase, i) => ({
      opId: `op-${String(i)}`,
      type: 'SET_SIGNAL_PHASE',
      junctionId: junction.junctionId,
      phaseId: phase.phaseId,
      durationSeconds: phase.durationSeconds + 1,
    }));
    expect(validatePatchSet(patch(ctx, same), ctx).valid).toBe(true);
  });

  it('TOPOLOGY_DEAD_END: reversing the only road into a junction, with the changed edge named', () => {
    const baseDirections = referenceDirections(ctx, []);
    const before = vehicleDegrees(referenceArcs(ctx, baseDirections));
    let found: { edge: EdgeInfo; junctionId: string } | undefined;
    for (const edge of lone(ctx)) {
      if (!edge.allowsVehicles) continue;
      const after = vehicleDegrees(
        referenceArcs(
          ctx,
          referenceDirections(ctx, [
            { opId: 'op-1', type: 'REVERSE_DIRECTION', edgeId: edge.edgeId },
          ]),
        ),
      );
      for (const junctionId of [edge.fromJunctionId, edge.toJunctionId]) {
        const [i0, o0] = before.get(junctionId) ?? [0, 0];
        const [i1, o1] = after.get(junctionId) ?? [0, 0];
        if (i0 > 0 && o0 > 0 && (i1 === 0 || o1 === 0)) found ??= { edge, junctionId };
      }
      if (found !== undefined) break;
    }
    if (found === undefined) throw new Error('fixture has a reversible dead-end edge');
    const result = validatePatchSet(
      patch(ctx, [{ opId: 'op-1', type: 'REVERSE_DIRECTION', edgeId: found.edge.edgeId }]),
      ctx,
    );
    expect(result.valid).toBe(false);
    const deadEnd = result.issues.find(
      (i) => i.code === 'TOPOLOGY_DEAD_END' && i.affectedIds[0] === found.junctionId,
    );
    expect(deadEnd?.affectedIds).toEqual([found.junctionId, found.edge.edgeId]);
  });

  it('TRANSIT_ROUTE_UNROUTABLE and its counterpart, on stops injected into a copy of the network', () => {
    const busEdges = lone(ctx).filter((e) => e.allowsBus);
    const arcs = referenceArcs(ctx, referenceDirections(ctx, []));
    const first = busEdges[0];
    const second = busEdges.find(
      (e) => first !== undefined && !referenceRoutable(arcs, first.edgeId, e.edgeId),
    );
    if (first === undefined || second === undefined)
      throw new Error('fixture has two unconnected bus edges');
    const stop = (id: string, edgeId: string) => ({
      type: 'Feature' as const,
      id,
      geometry: { type: 'Point' as const, coordinates: [-117.02, 32.52] as [number, number] },
      properties: { kind: 'stop' as const, edgeId },
    });
    const withStops: RoadsFeatureCollection = {
      ...roads,
      features: [
        ...roads.features,
        stop('stop-a1', first.edgeId),
        stop('stop-a2', first.edgeId),
        stop('stop-b1', second.edgeId),
      ],
    };
    const stopCtx = build(withStops);
    const route = (stopIds: string[]) => [
      {
        opId: 'op-1',
        type: 'UPSERT_TRANSIT_ROUTE',
        routeId: 'route-fixture1',
        mode: 'BUS',
        stopIds,
        headwayMinutes: 10,
      },
    ];
    const bad = validatePatchSet(patch(stopCtx, route(['stop-a1', 'stop-b1'])), stopCtx);
    expect(bad.issues).toMatchObject([
      {
        code: 'TRANSIT_ROUTE_UNROUTABLE',
        opId: 'op-1',
        affectedIds: ['route-fixture1', 'stop-a1', 'stop-b1'],
      },
    ]);
    expect(validatePatchSet(patch(stopCtx, route(['stop-a1', 'stop-a2'])), stopCtx)).toEqual({
      valid: true,
      issues: [],
      truncated: false,
    });
  });

  it('TRIPS_MAY_REROUTE: a direction change that keeps the network connected is valid with one warning', () => {
    const edge = lone(ctx).find(
      (e) =>
        validatePatchSet(
          patch(ctx, [{ opId: 'op-1', type: 'REVERSE_DIRECTION', edgeId: e.edgeId }]),
          ctx,
        ).valid,
    );
    if (edge === undefined) throw new Error('fixture has a harmless reversal');
    const result = validatePatchSet(
      patch(ctx, [{ opId: 'op-1', type: 'REVERSE_DIRECTION', edgeId: edge.edgeId }]),
      ctx,
    );
    expect(result).toMatchObject({
      valid: true,
      truncated: false,
      issues: [
        {
          code: 'TRIPS_MAY_REROUTE',
          severity: 'WARNING',
          opId: 'op-1',
          affectedIds: [edge.edgeId],
        },
      ],
    });
  });
});
