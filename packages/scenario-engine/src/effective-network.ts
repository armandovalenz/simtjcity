// Effective_Network: a patch set applied to the base network (9.2, 9.6). Pure; never mutates
// an argument. The result is a value, so equality is `effectiveNetworkKey`.
import { canonicalJson, type PatchSet } from '@simtj/contracts';
import type { Direction, EdgeInfo, NetworkContext, TransitRouteDef } from './network-context.js';

export interface EffectiveNetwork {
  /** Canonical edgeId to direction. */
  readonly direction: ReadonlyMap<string, Direction>;
  /** junctionId to phaseId to seconds. */
  readonly phaseDurations: ReadonlyMap<string, ReadonlyMap<string, number>>;
  readonly transitRoutes: ReadonlyMap<string, TransitRouteDef>;
}

export interface Arc {
  readonly arcId: string;
  readonly edgeId: string;
  readonly from: string;
  readonly to: string;
  readonly allowsVehicles: boolean;
  readonly allowsBus: boolean;
  readonly virtual: boolean;
}

function isCanonical(info: EdgeInfo): boolean {
  return info.canonicalEdgeId === info.edgeId;
}

/** The direction after one direction operation; `undefined` when the operation is not applicable. */
export function directionAfter(
  info: EdgeInfo,
  operation: { type: 'REVERSE_DIRECTION' } | { type: 'SET_EDGE_DIRECTION'; direction: Direction },
): Direction | undefined {
  if (!isCanonical(info)) return undefined;
  if (operation.type === 'SET_EDGE_DIRECTION') return operation.direction;
  return info.baseDirection === 'ONE_WAY_FORWARD' ? 'ONE_WAY_REVERSE' : undefined;
}

/** The base Effective_Network: the empty patch set. */
export function baseEffectiveNetwork(ctx: NetworkContext): EffectiveNetwork {
  const direction = new Map<string, Direction>();
  for (const info of ctx.edges.values()) {
    if (isCanonical(info)) direction.set(info.edgeId, info.baseDirection);
  }
  const phaseDurations = new Map<string, Map<string, number>>();
  for (const junction of ctx.junctions.values()) {
    if (!junction.signalized) continue;
    phaseDurations.set(
      junction.junctionId,
      new Map(junction.phases.map((phase) => [phase.phaseId, phase.durationSeconds] as const)),
    );
  }
  return { direction, phaseDurations, transitRoutes: new Map(ctx.baseTransitRoutes) };
}

/**
 * Applies the operations to the base. An operation whose target does not resolve is skipped,
 * because only `validatePatchSet` reports it. At most one direction operation exists per
 * canonical edge (RF-02), so the result does not depend on operation order.
 */
export function applyPatchSet(ctx: NetworkContext, patchSet: PatchSet): EffectiveNetwork {
  const base = baseEffectiveNetwork(ctx);
  const direction = new Map(base.direction);
  const phaseDurations = new Map<string, Map<string, number>>();
  for (const [junctionId, phases] of base.phaseDurations) {
    phaseDurations.set(junctionId, new Map(phases));
  }
  const transitRoutes = new Map(base.transitRoutes);

  for (const operation of patchSet.operations) {
    switch (operation.type) {
      case 'SET_EDGE_DIRECTION':
      case 'REVERSE_DIRECTION': {
        const info = ctx.edges.get(operation.edgeId);
        if (info === undefined) break;
        const next = directionAfter(info, operation);
        if (next !== undefined) direction.set(info.edgeId, next);
        break;
      }
      case 'SET_SIGNAL_PHASE': {
        const phases = phaseDurations.get(operation.junctionId);
        if (phases?.has(operation.phaseId) === true) {
          phases.set(operation.phaseId, operation.durationSeconds);
        }
        break;
      }
      case 'UPSERT_TRANSIT_ROUTE': {
        transitRoutes.set(operation.routeId, {
          routeId: operation.routeId,
          ...(operation.name === undefined ? {} : { name: operation.name }),
          stopIds: [...operation.stopIds],
          headwayMinutes: operation.headwayMinutes,
        });
        break;
      }
      case 'REMOVE_TRANSIT_ROUTE': {
        transitRoutes.delete(operation.routeId);
        break;
      }
      default: {
        operation satisfies never;
      }
    }
  }
  return { direction, phaseDurations, transitRoutes };
}

function compareArcs(a: Arc, b: Arc): number {
  if (a.arcId < b.arcId) return -1;
  return a.arcId > b.arcId ? 1 : 0;
}

/**
 * Directed arcs of the Effective_Network, sorted by `arcId`. For canonical edge E (a to b) with
 * twin T (b to a): FORWARD gives E's arc, REVERSE gives T's arc, TWO_WAY gives both. A lone edge
 * set to REVERSE gets a virtual arc `E~r` (b to a, E's permissions) in place of its own arc.
 */
export function arcsOf(ctx: NetworkContext, eff: EffectiveNetwork): readonly Arc[] {
  const arcs: Arc[] = [];
  const real = (info: EdgeInfo): Arc => ({
    arcId: info.edgeId,
    edgeId: info.edgeId,
    from: info.fromJunctionId,
    to: info.toJunctionId,
    allowsVehicles: info.allowsVehicles,
    allowsBus: info.allowsBus,
    virtual: false,
  });
  for (const info of ctx.edges.values()) {
    if (!isCanonical(info)) continue;
    const direction = eff.direction.get(info.edgeId) ?? info.baseDirection;
    const twin = info.twinEdgeId === null ? undefined : ctx.edges.get(info.twinEdgeId);
    const forward = direction === 'ONE_WAY_FORWARD' || direction === 'TWO_WAY';
    const backward = direction === 'ONE_WAY_REVERSE' || direction === 'TWO_WAY';
    if (forward) arcs.push(real(info));
    if (backward) {
      if (twin === undefined) {
        arcs.push({
          arcId: `${info.edgeId}~r`,
          edgeId: info.edgeId,
          from: info.toJunctionId,
          to: info.fromJunctionId,
          allowsVehicles: info.allowsVehicles,
          allowsBus: info.allowsBus,
          virtual: true,
        });
      } else {
        arcs.push(real(twin));
      }
    }
  }
  return arcs.sort(compareArcs);
}

function sortedEntries<V>(map: ReadonlyMap<string, V>): Array<[string, V]> {
  return [...map.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
}

/** Canonical JSON of an Effective_Network; equal networks give equal strings. */
export function effectiveNetworkKey(eff: EffectiveNetwork): string {
  return canonicalJson({
    direction: sortedEntries(eff.direction),
    phaseDurations: sortedEntries(eff.phaseDurations).map(([junctionId, phases]) => [
      junctionId,
      sortedEntries(phases),
    ]),
    transitRoutes: sortedEntries(eff.transitRoutes).map(([routeId, route]) => [
      routeId,
      {
        routeId: route.routeId,
        ...(route.name === undefined ? {} : { name: route.name }),
        stopIds: route.stopIds,
        headwayMinutes: route.headwayMinutes,
      },
    ]),
  });
}
