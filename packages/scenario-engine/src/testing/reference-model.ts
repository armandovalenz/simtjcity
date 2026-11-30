// Independent reference implementations for the validation properties (15 and 16). They derive
// the effective direction and arcs straight from the operations and use a plain depth-first
// search, sharing no code with `applyPatchSet`, `arcsOf` or `graph.ts`.
import type { Operation, PatchSet } from '@simtj/contracts';
import type { Direction, EdgeInfo, NetworkContext } from '../network-context.js';

export interface RefArc {
  readonly edgeId: string;
  readonly from: string;
  readonly to: string;
  readonly vehicles: boolean;
  readonly bus: boolean;
}

/** The effective direction of every canonical edge, from the direction operations alone. */
export function referenceDirections(
  ctx: NetworkContext,
  operations: readonly Operation[],
): Map<string, Direction> {
  const directions = new Map<string, Direction>();
  for (const info of ctx.edges.values()) {
    if (info.canonicalEdgeId === info.edgeId) directions.set(info.edgeId, info.baseDirection);
  }
  for (const operation of operations) {
    if (operation.type === 'SET_EDGE_DIRECTION' && directions.has(operation.edgeId)) {
      directions.set(operation.edgeId, operation.direction);
    }
    if (operation.type === 'REVERSE_DIRECTION') {
      const info = ctx.edges.get(operation.edgeId);
      if (info?.baseDirection === 'ONE_WAY_FORWARD')
        directions.set(operation.edgeId, 'ONE_WAY_REVERSE');
    }
  }
  return directions;
}

/**
 * Which junctions have a signal after the operations, from the operations alone: the base
 * signals, plus ADD_TRAFFIC_SIGNAL junctions that have none, minus REMOVE_TRAFFIC_SIGNAL ones.
 */
export function referenceSignalized(
  ctx: NetworkContext,
  operations: readonly Operation[],
): Map<string, boolean> {
  const result = new Map<string, boolean>();
  for (const junction of ctx.junctions.values())
    result.set(junction.junctionId, junction.signalized);
  for (const operation of operations) {
    if (operation.type === 'ADD_TRAFFIC_SIGNAL' && result.get(operation.junctionId) === false) {
      result.set(operation.junctionId, true);
    }
    if (operation.type === 'REMOVE_TRAFFIC_SIGNAL' && result.get(operation.junctionId) === true) {
      result.set(operation.junctionId, false);
    }
  }
  return result;
}
export function referenceArcs(
  ctx: NetworkContext,
  directions: ReadonlyMap<string, Direction>,
): RefArc[] {
  const arcs: RefArc[] = [];
  for (const [edgeId, direction] of directions) {
    const edge = ctx.edges.get(edgeId);
    if (edge === undefined) continue;
    const twin = edge.twinEdgeId === null ? undefined : ctx.edges.get(edge.twinEdgeId);
    const own = (e: EdgeInfo): RefArc => ({
      edgeId: e.edgeId,
      from: e.fromJunctionId,
      to: e.toJunctionId,
      vehicles: e.allowsVehicles,
      bus: e.allowsBus,
    });
    if (direction !== 'ONE_WAY_REVERSE') arcs.push(own(edge));
    if (direction !== 'ONE_WAY_FORWARD') {
      arcs.push(
        twin !== undefined
          ? own(twin)
          : {
              edgeId: edge.edgeId,
              from: edge.toJunctionId,
              to: edge.fromJunctionId,
              vehicles: edge.allowsVehicles,
              bus: edge.allowsBus,
            },
      );
    }
  }
  return arcs;
}

/** Junction to [incoming, outgoing] counts of vehicle arcs. */
export function vehicleDegrees(arcs: readonly RefArc[]): Map<string, [number, number]> {
  const degrees = new Map<string, [number, number]>();
  const at = (id: string): [number, number] => {
    const existing = degrees.get(id);
    if (existing !== undefined) return existing;
    const created: [number, number] = [0, 0];
    degrees.set(id, created);
    return created;
  };
  for (const arc of arcs) {
    if (!arc.vehicles) continue;
    at(arc.to)[0] += 1;
    at(arc.from)[1] += 1;
  }
  return degrees;
}

/** Depth-first search for a bus path from any arc of `fromEdge` to any arc of `toEdge`. */
export function referenceRoutable(
  arcs: readonly RefArc[],
  fromEdge: string,
  toEdge: string,
): boolean {
  const bus = arcs.filter((arc) => arc.bus);
  const visited = new Set<RefArc>();
  const stack = bus.filter((arc) => arc.edgeId === fromEdge);
  while (stack.length > 0) {
    const arc = stack.pop();
    if (arc === undefined || visited.has(arc)) continue;
    visited.add(arc);
    if (arc.edgeId === toEdge) return true;
    for (const next of bus) if (next.from === arc.to && !visited.has(next)) stack.push(next);
  }
  return false;
}

export interface RefRoute {
  routeId: string;
  stopIds: readonly string[];
}

/** Base routes with the transit operations applied. */
export function referenceRoutes(ctx: NetworkContext, patchSet: PatchSet): RefRoute[] {
  const routes = new Map<string, RefRoute>();
  for (const route of ctx.baseTransitRoutes.values()) routes.set(route.routeId, route);
  for (const operation of patchSet.operations) {
    if (operation.type === 'UPSERT_TRANSIT_ROUTE') {
      routes.set(operation.routeId, { routeId: operation.routeId, stopIds: operation.stopIds });
    }
    if (operation.type === 'REMOVE_TRANSIT_ROUTE') routes.delete(operation.routeId);
  }
  return [...routes.values()];
}
