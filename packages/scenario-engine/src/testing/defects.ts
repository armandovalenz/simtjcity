// Defect injection (2d-editor 5.5): a patch set with exactly one injected defect and the issue
// `validatePatchSet` must report for it (Property 14). Defects that need structure the context
// lacks (a signalized junction, a base two-way edge, ...) yield `null`, so a property skips them.
import {
  CURRENT_SCHEMA_VERSION,
  MAX_SIGNAL_CYCLE_SECONDS,
  MIN_SIGNAL_CYCLE_SECONDS,
} from '@simtj/contracts';
import fc from 'fast-check';
import type { IssueCode } from '../issue-codes.js';
import type { EdgeInfo, JunctionInfo, NetworkContext } from '../network-context.js';

export interface ExpectedIssue {
  code: IssueCode;
  opId?: string;
  relatedOpIds?: readonly string[];
  affectedIds: readonly string[];
}

export interface Defect {
  /** A short name for the injected defect, for failure messages. */
  kind: string;
  patchSet: unknown;
  expected: ExpectedIssue;
}

type Operation = Record<string, unknown>;

const patchSetOf = (ctx: NetworkContext, operations: Operation[], base?: string): unknown => ({
  schemaVersion: CURRENT_SCHEMA_VERSION.PatchSet,
  baseNetworkRevisionId: base ?? ctx.networkRevisionId,
  operations,
});

const canonicalEdges = (ctx: NetworkContext): EdgeInfo[] =>
  [...ctx.edges.values()].filter((e) => e.canonicalEdgeId === e.edgeId);

function pick<T>(values: readonly T[]): fc.Arbitrary<T> | undefined {
  return values.length === 0 ? undefined : fc.constantFrom(...values);
}

function fromPick<T>(values: readonly T[], build: (value: T) => Defect): fc.Arbitrary<Defect>[] {
  const arbitrary = pick(values);
  return arbitrary === undefined ? [] : [arbitrary.map(build)];
}

function validationErrors(ctx: NetworkContext): fc.Arbitrary<Defect>[] {
  const routeId = 'route-defect01';
  const stops = [...ctx.stops.keys()];
  const upsert = (stopIds: string[]): Operation => ({
    opId: 'op-d1',
    type: 'UPSERT_TRANSIT_ROUTE',
    routeId,
    mode: 'BUS',
    stopIds,
    headwayMinutes: 10,
  });
  return [
    fc.constantFrom(0, 1).map((count) => ({
      kind: 'route with fewer than 2 stops',
      patchSet: patchSetOf(ctx, [upsert(stops.slice(0, count))]),
      expected: { code: 'VALIDATION_ERROR' as const, opId: 'op-d1', affectedIds: [routeId] },
    })),
    fc.constant<Defect>({
      kind: 'route with 101 stops',
      patchSet: patchSetOf(ctx, [
        upsert(Array.from({ length: 101 }, (_, i) => `stop-over-${String(i)}`)),
      ]),
      expected: { code: 'VALIDATION_ERROR', opId: 'op-d1', affectedIds: [routeId] },
    }),
    fc.constantFrom(0, 301).map((durationSeconds) => ({
      kind: 'phase duration out of bounds',
      patchSet: patchSetOf(ctx, [
        {
          opId: 'op-d1',
          type: 'SET_SIGNAL_PHASE',
          junctionId: 'j-any',
          phaseId: 'phase-0',
          durationSeconds,
        },
      ]),
      expected: {
        code: 'VALIDATION_ERROR' as const,
        opId: 'op-d1',
        affectedIds: ['j-any', 'phase-0'],
      },
    })),
    fc.constant<Defect>({
      kind: 'operation of an unknown type',
      patchSet: patchSetOf(ctx, [{ opId: 'op-d1', type: 'TELEPORT_EDGE', edgeId: 'e0' }]),
      expected: { code: 'VALIDATION_ERROR', opId: 'op-d1', affectedIds: ['e0'] },
    }),
    fc.constant<Defect>({
      kind: 'duplicate opId',
      patchSet: patchSetOf(ctx, [
        { opId: 'op-d1', type: 'REVERSE_DIRECTION', edgeId: 'ghost-a' },
        { opId: 'op-d1', type: 'REVERSE_DIRECTION', edgeId: 'ghost-b' },
      ]),
      expected: { code: 'VALIDATION_ERROR', opId: 'op-d1', affectedIds: ['ghost-a'] },
    }),
    fc.constant<Defect>({
      kind: 'two operations on one target',
      patchSet: patchSetOf(ctx, [
        { opId: 'op-d1', type: 'REVERSE_DIRECTION', edgeId: 'ghost-a' },
        { opId: 'op-d2', type: 'SET_EDGE_DIRECTION', edgeId: 'ghost-a', direction: 'TWO_WAY' },
      ]),
      expected: { code: 'VALIDATION_ERROR', opId: 'op-d2', affectedIds: ['ghost-a'] },
    }),
  ];
}

function unknownReferences(ctx: NetworkContext): fc.Arbitrary<Defect>[] {
  const signalized = [...ctx.junctions.values()].filter((j) => j.signalized && j.phases.length > 0);
  const stops = [...ctx.stops.keys()];
  const defects: fc.Arbitrary<Defect>[] = [
    fc.constant<Defect>({
      kind: 'unknown edge',
      patchSet: patchSetOf(ctx, [
        { opId: 'op-d1', type: 'REVERSE_DIRECTION', edgeId: 'ghost-edge' },
      ]),
      expected: { code: 'UNKNOWN_REFERENCE', opId: 'op-d1', affectedIds: ['ghost-edge'] },
    }),
    fc.constant<Defect>({
      kind: 'unknown junction',
      patchSet: patchSetOf(ctx, [
        {
          opId: 'op-d1',
          type: 'SET_SIGNAL_PHASE',
          junctionId: 'ghost-junction',
          phaseId: 'phase-0',
          durationSeconds: 20,
        },
      ]),
      expected: { code: 'UNKNOWN_REFERENCE', opId: 'op-d1', affectedIds: ['ghost-junction'] },
    }),
    fc.constant<Defect>({
      kind: 'add signal at an unknown junction',
      patchSet: patchSetOf(ctx, [
        { opId: 'op-d1', type: 'ADD_TRAFFIC_SIGNAL', junctionId: 'ghost-junction' },
      ]),
      expected: { code: 'UNKNOWN_REFERENCE', opId: 'op-d1', affectedIds: ['ghost-junction'] },
    }),
    fc.constant<Defect>({
      kind: 'remove signal at an unknown junction',
      patchSet: patchSetOf(ctx, [
        { opId: 'op-d1', type: 'REMOVE_TRAFFIC_SIGNAL', junctionId: 'ghost-junction' },
      ]),
      expected: { code: 'UNKNOWN_REFERENCE', opId: 'op-d1', affectedIds: ['ghost-junction'] },
    }),
    fc.constant<Defect>({
      kind: 'unknown route',
      patchSet: patchSetOf(ctx, [
        { opId: 'op-d1', type: 'REMOVE_TRANSIT_ROUTE', routeId: 'route-ghost000' },
      ]),
      expected: { code: 'UNKNOWN_REFERENCE', opId: 'op-d1', affectedIds: ['route-ghost000'] },
    }),
    ...fromPick(signalized, (junction) => ({
      kind: 'unknown phase',
      patchSet: patchSetOf(ctx, [
        {
          opId: 'op-d1',
          type: 'SET_SIGNAL_PHASE',
          junctionId: junction.junctionId,
          phaseId: 'ghost-phase',
          durationSeconds: 20,
        },
      ]),
      expected: { code: 'UNKNOWN_REFERENCE' as const, opId: 'op-d1', affectedIds: ['ghost-phase'] },
    })),
    ...fromPick(stops, (stopId) => ({
      kind: 'unknown stop',
      patchSet: patchSetOf(ctx, [
        {
          opId: 'op-d1',
          type: 'UPSERT_TRANSIT_ROUTE',
          routeId: 'route-defect01',
          mode: 'BUS',
          stopIds: [stopId, 'ghost-stop'],
          headwayMinutes: 10,
        },
      ]),
      expected: { code: 'UNKNOWN_REFERENCE' as const, opId: 'op-d1', affectedIds: ['ghost-stop'] },
    })),
  ];
  return defects;
}

function invalidTargets(ctx: NetworkContext): fc.Arbitrary<Defect>[] {
  const unsignalized = [...ctx.junctions.values()].filter((j) => !j.signalized);
  const signalizedJunctions = [...ctx.junctions.values()].filter((j) => j.signalized);
  const twinSides = [...ctx.edges.values()].filter((e) => e.canonicalEdgeId !== e.edgeId);
  const baseTwoWay = canonicalEdges(ctx).filter((e) => e.baseDirection === 'TWO_WAY');
  const decoyed = canonicalEdges(ctx).filter(
    (e) => e.twinEdgeId === null && ctx.edges.has(`-${e.edgeId}`),
  );
  return [
    ...fromPick(unsignalized, (junction) => ({
      kind: 'signal on an unsignalized junction',
      patchSet: patchSetOf(ctx, [
        {
          opId: 'op-d1',
          type: 'SET_SIGNAL_PHASE',
          junctionId: junction.junctionId,
          phaseId: 'phase-0',
          durationSeconds: 20,
        },
      ]),
      expected: {
        code: 'INVALID_OPERATION_TARGET' as const,
        opId: 'op-d1',
        affectedIds: [junction.junctionId],
      },
    })),
    ...fromPick(signalizedJunctions, (junction) => ({
      kind: 'add signal at a base signalized junction',
      patchSet: patchSetOf(ctx, [
        { opId: 'op-d1', type: 'ADD_TRAFFIC_SIGNAL', junctionId: junction.junctionId },
      ]),
      expected: {
        code: 'INVALID_OPERATION_TARGET' as const,
        opId: 'op-d1',
        affectedIds: [junction.junctionId],
      },
    })),
    ...fromPick(unsignalized, (junction) => ({
      kind: 'remove signal at a base unsignalized junction',
      patchSet: patchSetOf(ctx, [
        { opId: 'op-d1', type: 'REMOVE_TRAFFIC_SIGNAL', junctionId: junction.junctionId },
      ]),
      expected: {
        code: 'INVALID_OPERATION_TARGET' as const,
        opId: 'op-d1',
        affectedIds: [junction.junctionId],
      },
    })),
    ...fromPick(unsignalized, (junction) => ({
      kind: 'phase edit at a junction added in the same patch set',
      patchSet: patchSetOf(ctx, [
        { opId: 'op-d2', type: 'ADD_TRAFFIC_SIGNAL', junctionId: junction.junctionId },
        {
          opId: 'op-d1',
          type: 'SET_SIGNAL_PHASE',
          junctionId: junction.junctionId,
          phaseId: 'phase-0',
          durationSeconds: 20,
        },
      ]),
      expected: {
        code: 'INVALID_OPERATION_TARGET' as const,
        opId: 'op-d1',
        affectedIds: [junction.junctionId],
      },
    })),
    ...fromPick(baseTwoWay, (edge) => ({
      kind: 'reverse on a base two-way edge',
      patchSet: patchSetOf(ctx, [
        { opId: 'op-d1', type: 'REVERSE_DIRECTION', edgeId: edge.edgeId },
      ]),
      expected: {
        code: 'INVALID_OPERATION_TARGET' as const,
        opId: 'op-d1',
        affectedIds: [edge.edgeId],
      },
    })),
    ...fromPick(twinSides, (edge) => ({
      kind: 'direction operation on a non-canonical twin',
      patchSet: patchSetOf(ctx, [
        {
          opId: 'op-d1',
          type: 'SET_EDGE_DIRECTION',
          edgeId: edge.edgeId,
          direction: 'ONE_WAY_FORWARD',
        },
      ]),
      expected: {
        code: 'INVALID_OPERATION_TARGET' as const,
        opId: 'op-d1',
        affectedIds: [edge.edgeId],
      },
    })),
    ...fromPick(decoyed, (edge) => ({
      kind: 'TWO_WAY on a lone edge while a non-twin -E exists',
      patchSet: patchSetOf(ctx, [
        { opId: 'op-d1', type: 'SET_EDGE_DIRECTION', edgeId: edge.edgeId, direction: 'TWO_WAY' },
      ]),
      expected: {
        code: 'INVALID_OPERATION_TARGET' as const,
        opId: 'op-d1',
        affectedIds: [edge.edgeId, `-${edge.edgeId}`],
      },
    })),
  ];
}

function conflicts(ctx: NetworkContext): fc.Arbitrary<Defect>[] {
  const pairs: Array<{ edge: EdgeInfo; junctionId: string; phaseId: string }> = [];
  for (const edge of canonicalEdges(ctx)) {
    // Skip edges whose direction operation would itself be an invalid target.
    for (const junctionId of new Set([edge.fromJunctionId, edge.toJunctionId])) {
      const junction = ctx.junctions.get(junctionId);
      const phase = junction?.signalized === true ? junction.phases[0] : undefined;
      if (phase !== undefined) pairs.push({ edge, junctionId, phaseId: phase.phaseId });
    }
  }
  const removable = [...ctx.junctions.values()].filter((j) => j.signalized && j.phases.length > 0);
  const removeConflicts = fromPick(removable, (junction) => ({
    kind: 'phase edit at a junction whose signal is removed',
    patchSet: patchSetOf(ctx, [
      { opId: 'op-d2', type: 'REMOVE_TRAFFIC_SIGNAL', junctionId: junction.junctionId },
      {
        opId: 'op-d1',
        type: 'SET_SIGNAL_PHASE',
        junctionId: junction.junctionId,
        phaseId: junction.phases[0]?.phaseId ?? 'phase-0',
        durationSeconds: 20,
      },
    ]),
    expected: {
      code: 'CONFLICTING_OPERATIONS' as const,
      opId: 'op-d1',
      relatedOpIds: ['op-d2'],
      affectedIds: [junction.junctionId],
    },
  }));
  return [
    ...removeConflicts,
    ...fromPick(pairs, ({ edge, junctionId, phaseId }) => ({
      kind: 'signal edit at an end junction of a changed edge',
      patchSet: patchSetOf(ctx, [
        edge.baseDirection === 'ONE_WAY_FORWARD'
          ? { opId: 'op-d2', type: 'REVERSE_DIRECTION', edgeId: edge.edgeId }
          : {
              opId: 'op-d2',
              type: 'SET_EDGE_DIRECTION',
              edgeId: edge.edgeId,
              direction: 'ONE_WAY_FORWARD',
            },
        { opId: 'op-d1', type: 'SET_SIGNAL_PHASE', junctionId, phaseId, durationSeconds: 20 },
      ]),
      expected: {
        code: 'CONFLICTING_OPERATIONS' as const,
        opId: 'op-d1',
        relatedOpIds: ['op-d2'],
        affectedIds: [junctionId, edge.edgeId],
      },
    })),
  ];
}

function cycleOutOfRange(ctx: NetworkContext): fc.Arbitrary<Defect>[] {
  const signalized = [...ctx.junctions.values()].filter(
    (j) => j.signalized && j.phases.length >= 2,
  );
  // A true ERROR needs the cycle out of range AND not grandfathered (ED-3, A-30): a base cycle that is
  // already out of range on the same side is only a WARNING unless the patch set moves it further
  // out. So `above` needs a cycle above the base and `below` needs one below it.
  const errors = (junction: JunctionInfo) => {
    const base = junction.phases.reduce((sum, phase) => sum + phase.durationSeconds, 0);
    const count = junction.phases.length;
    const options: number[] = [];
    if (count < MIN_SIGNAL_CYCLE_SECONDS && (base >= MIN_SIGNAL_CYCLE_SECONDS || count < base)) {
      options.push(1);
    }
    if (count * 300 > MAX_SIGNAL_CYCLE_SECONDS && count * 300 > base) options.push(300);
    return options;
  };
  const usable = signalized.filter((junction) => errors(junction).length > 0);
  const usableChoice = pick(usable);
  if (usableChoice === undefined) return [];
  return [
    usableChoice
      .chain((junction) =>
        fc.constantFrom(...errors(junction)).map((seconds) => ({ junction, seconds })),
      )
      .map(({ junction, seconds }) => ({
        kind: seconds === 1 ? 'cycle below the minimum' : 'cycle above the maximum',
        patchSet: patchSetOf(
          ctx,
          junction.phases.map((phase, i) => ({
            opId: `op-d${String(i + 1)}`,
            type: 'SET_SIGNAL_PHASE',
            junctionId: junction.junctionId,
            phaseId: phase.phaseId,
            durationSeconds: seconds,
          })),
        ),
        expected: {
          code: 'SIGNAL_CYCLE_OUT_OF_RANGE' as const,
          affectedIds: [junction.junctionId],
        },
      })),
  ];
}
/**
 * Patch sets with one injected defect of the given code, or `null` when the context has no
 * place to inject it. Codes without an injector here (`TOPOLOGY_DEAD_END`,
 * `TRANSIT_ROUTE_UNROUTABLE`, `TRIPS_MAY_REROUTE`, `SIGNAL_CYCLE_STILL_OUT_OF_RANGE`) are covered by their own properties.
 */
export function arbDefectivePatchSetFor(
  ctx: NetworkContext,
  code: IssueCode,
): fc.Arbitrary<Defect | null> {
  let defects: fc.Arbitrary<Defect>[] = [];
  switch (code) {
    case 'VALIDATION_ERROR':
      defects = validationErrors(ctx);
      break;
    case 'NETWORK_REVISION_MISMATCH':
      defects = [
        fc.constant<Defect>({
          kind: 'foreign baseNetworkRevisionId',
          patchSet: patchSetOf(ctx, [], 'net-foreign-9999'),
          expected: { code, affectedIds: [] },
        }),
      ];
      break;
    case 'UNKNOWN_REFERENCE':
      defects = unknownReferences(ctx);
      break;
    case 'INVALID_OPERATION_TARGET':
      defects = invalidTargets(ctx);
      break;
    case 'CONFLICTING_OPERATIONS':
      defects = conflicts(ctx);
      break;
    case 'SIGNAL_CYCLE_OUT_OF_RANGE':
      defects = cycleOutOfRange(ctx);
      break;
    default:
      defects = [];
  }
  return defects.length === 0 ? fc.constant(null) : fc.oneof(...defects);
}
