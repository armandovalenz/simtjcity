// Network_Context: the lookup structure every engine function reads (2d-editor design
// "@simtj/scenario-engine public API", ED-1, ED-4). Built from the two artifacts of one network
// revision, `networkIdIndex` and `roads.geojson`, and checked for consistency first. The
// Version_Service, the Approval_Endpoint and the editor call the same builder (geo X-07).
import type { NetworkIdIndex } from '@simtj/contracts';
import type { BaseTransitRoute, RoadsFeatureCollection } from '@simtj/geospatial';

export type Direction = 'ONE_WAY_FORWARD' | 'ONE_WAY_REVERSE' | 'TWO_WAY';

export interface EdgeInfo {
  readonly edgeId: string;
  readonly fromJunctionId: string;
  readonly toJunctionId: string;
  readonly allowsVehicles: boolean;
  readonly allowsBus: boolean;
  readonly inStudyArea: boolean;
  readonly name: string | null;
  /** The edge itself, or its twin's ID when this edge is the `-` twin of a pair. */
  readonly canonicalEdgeId: string;
  readonly twinEdgeId: string | null;
  /** Meaningful on canonical edges: `TWO_WAY` for a twin pair, `ONE_WAY_FORWARD` alone. */
  readonly baseDirection: Direction;
}

export interface JunctionInfo {
  readonly junctionId: string;
  readonly signalized: boolean;
  readonly phases: ReadonlyArray<{ readonly phaseId: string; readonly durationSeconds: number }>;
}

/** The base route shape is imported, never redeclared (geo GP-25, X-17). */
export type TransitRouteDef = BaseTransitRoute;

export interface NetworkContext {
  readonly networkRevisionId: string;
  readonly index: NetworkIdIndex;
  readonly edges: ReadonlyMap<string, EdgeInfo>;
  readonly junctions: ReadonlyMap<string, JunctionInfo>;
  readonly stops: ReadonlyMap<string, { readonly stopId: string; readonly edgeId: string }>;
  readonly baseTransitRoutes: ReadonlyMap<string, TransitRouteDef>;
  /**
   * Optional: the signal program (`tlsId`) of each signalized junction, from `NetworkGeometry`.
   * Junctions sharing a program form a joined signal. Absent when the revision has no geometry;
   * the engine then knows no groups and never guesses one (`signal-groups.ts`).
   */
  readonly signalProgramIds?: ReadonlyMap<string, string>;
}

export type NetworkContextErrorDetail =
  | 'ID_SET_MISMATCH'
  | 'UNKNOWN_JUNCTION'
  | 'UNKNOWN_STOP_EDGE'
  | 'PHASE_SET_MISMATCH'
  | 'ROUTE_SET_MISMATCH'
  | 'UNKNOWN_ROUTE_STOP';

export type NetworkContextError =
  | { code: 'NETWORK_REVISION_MISMATCH'; expected: string; actual: string }
  | { code: 'VALIDATION_ERROR'; path: string; detail: NetworkContextErrorDetail };

export type NetworkContextResult =
  { ok: true; context: NetworkContext } | { ok: false; errors: NetworkContextError[] };

/** Sorted copy, in code-unit order, so comparisons do not depend on artifact order. */
function sortedUnique(values: readonly string[]): string[] {
  return [...new Set(values)].sort();
}

function sameIdSet(a: readonly string[], b: readonly string[]): boolean {
  const sa = sortedUnique(a);
  const sb = sortedUnique(b);
  return sa.length === sb.length && sa.every((value, i) => value === sb[i]);
}

function leadingDashes(id: string): number {
  let count = 0;
  while (id.charAt(count) === '-') count += 1;
  return count;
}

interface RawEdge {
  readonly id: string;
  readonly props: {
    readonly fromJunctionId: string;
    readonly toJunctionId: string;
    readonly allowsVehicles: boolean;
    readonly allowsBus: boolean;
    readonly inStudyArea: boolean;
    readonly name?: string | undefined;
  };
}

/**
 * Pairs edge E (a to b) with edge T (b to a) when T's ID is `-` plus E's ID (ED-1). The ID
 * without the dash is canonical. Edges with fewer leading dashes pair first, so `X` and `-X`
 * pair before `-X` and `--X` could.
 */
function pairTwins(edges: readonly RawEdge[]): Map<string, EdgeInfo> {
  const byId = new Map(edges.map((edge) => [edge.id, edge]));
  const ordered = [...edges].sort(
    (a, b) => leadingDashes(a.id) - leadingDashes(b.id) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
  const twinOf = new Map<string, string>();
  for (const edge of ordered) {
    if (twinOf.has(edge.id)) continue;
    const candidate = byId.get(`-${edge.id}`);
    if (candidate === undefined || twinOf.has(candidate.id)) continue;
    if (
      candidate.props.fromJunctionId === edge.props.toJunctionId &&
      candidate.props.toJunctionId === edge.props.fromJunctionId
    ) {
      twinOf.set(edge.id, candidate.id);
      twinOf.set(candidate.id, edge.id);
    }
  }
  const infos = new Map<string, EdgeInfo>();
  for (const edge of edges) {
    const twinId = twinOf.get(edge.id) ?? null;
    const isTwinSide = twinId !== null && edge.id === `-${twinId}`;
    infos.set(edge.id, {
      edgeId: edge.id,
      fromJunctionId: edge.props.fromJunctionId,
      toJunctionId: edge.props.toJunctionId,
      allowsVehicles: edge.props.allowsVehicles,
      allowsBus: edge.props.allowsBus,
      inStudyArea: edge.props.inStudyArea,
      name: edge.props.name ?? null,
      canonicalEdgeId: isTwinSide ? twinId : edge.id,
      twinEdgeId: twinId,
      baseDirection: twinId === null ? 'ONE_WAY_FORWARD' : 'TWO_WAY',
    });
  }
  return infos;
}

/**
 * Builds the Network_Context of one network revision. Returns every inconsistency found
 * between the two documents; the context exists only when there is none.
 */
export function buildNetworkContext(
  index: NetworkIdIndex,
  roads: RoadsFeatureCollection,
): NetworkContextResult {
  const errors: NetworkContextError[] = [];
  if (roads.networkRevisionId !== index.networkRevisionId) {
    errors.push({
      code: 'NETWORK_REVISION_MISMATCH',
      expected: index.networkRevisionId,
      actual: roads.networkRevisionId,
    });
    return { ok: false, errors };
  }

  const rawEdges: RawEdge[] = [];
  const junctions = new Map<string, JunctionInfo>();
  const stops = new Map<string, { stopId: string; edgeId: string }>();
  roads.features.forEach((feature) => {
    const properties = feature.properties;
    if (properties.kind === 'edge') {
      rawEdges.push({ id: feature.id, props: properties });
    } else if (properties.kind === 'junction') {
      const phases = properties.signalPhases ?? [];
      junctions.set(feature.id, {
        junctionId: feature.id,
        signalized: properties.signalized,
        phases: phases.map((phase) => ({
          phaseId: phase.phaseId,
          durationSeconds: phase.durationSeconds,
        })),
      });
    } else {
      stops.set(feature.id, { stopId: feature.id, edgeId: properties.edgeId });
    }
  });

  const edgeIds = rawEdges.map((edge) => edge.id);
  if (!sameIdSet(edgeIds, index.edgeIds) || new Set(edgeIds).size !== edgeIds.length) {
    errors.push({ code: 'VALIDATION_ERROR', path: '/edgeIds', detail: 'ID_SET_MISMATCH' });
  }
  const junctionIds = [...junctions.keys()];
  if (!sameIdSet(junctionIds, index.junctionIds)) {
    errors.push({ code: 'VALIDATION_ERROR', path: '/junctionIds', detail: 'ID_SET_MISMATCH' });
  }

  rawEdges.forEach((edge) => {
    for (const field of ['fromJunctionId', 'toJunctionId'] as const) {
      if (!junctions.has(edge.props[field])) {
        errors.push({
          code: 'VALIDATION_ERROR',
          path: `/edges/${edge.id}/${field}`,
          detail: 'UNKNOWN_JUNCTION',
        });
      }
    }
  });

  const edgeIdSet = new Set(edgeIds);
  for (const stop of stops.values()) {
    if (!edgeIdSet.has(stop.edgeId)) {
      errors.push({
        code: 'VALIDATION_ERROR',
        path: `/stops/${stop.stopId}/edgeId`,
        detail: 'UNKNOWN_STOP_EDGE',
      });
    }
  }

  // Signal phase IDs of roads.geojson equal the index `phaseIds`, junction for junction.
  const indexPhases = new Map(
    index.signalizedJunctionIds.map((entry) => [entry.junctionId, entry.phaseIds] as const),
  );
  const roadsSignals = [...junctions.values()].filter((junction) => junction.signalized);
  let phasesMatch = indexPhases.size === index.signalizedJunctionIds.length;
  phasesMatch = phasesMatch && roadsSignals.length === indexPhases.size;
  if (phasesMatch) {
    for (const junction of roadsSignals) {
      const expected = indexPhases.get(junction.junctionId);
      const phaseIds = junction.phases.map((phase) => phase.phaseId);
      if (expected === undefined || !sameIdSet(phaseIds, expected)) {
        phasesMatch = false;
        break;
      }
    }
  }
  if (!phasesMatch) {
    errors.push({
      code: 'VALIDATION_ERROR',
      path: '/signalizedJunctionIds',
      detail: 'PHASE_SET_MISMATCH',
    });
  }

  // G8: the transitRoutes member names the same routes as the index, and only known stops.
  const routeIds = roads.transitRoutes.map((route) => route.routeId);
  if (!sameIdSet(routeIds, index.transitRouteIds) || new Set(routeIds).size !== routeIds.length) {
    errors.push({ code: 'VALIDATION_ERROR', path: '/transitRoutes', detail: 'ROUTE_SET_MISMATCH' });
  }
  roads.transitRoutes.forEach((route, routePosition) => {
    route.stopIds.forEach((stopId, stopPosition) => {
      if (!stops.has(stopId)) {
        errors.push({
          code: 'VALIDATION_ERROR',
          path: `/transitRoutes/${String(routePosition)}/stopIds/${String(stopPosition)}`,
          detail: 'UNKNOWN_ROUTE_STOP',
        });
      }
    });
  });

  if (errors.length > 0) return { ok: false, errors };

  return {
    ok: true,
    context: {
      networkRevisionId: index.networkRevisionId,
      index,
      edges: pairTwins(rawEdges),
      junctions,
      stops,
      baseTransitRoutes: new Map(roads.transitRoutes.map((route) => [route.routeId, route])),
    },
  };
}

/** The same context with the signal program of each junction attached (`signal-groups.ts`). */
export function withSignalPrograms(
  context: NetworkContext,
  signalProgramIds: ReadonlyMap<string, string>,
): NetworkContext {
  return { ...context, signalProgramIds };
}
