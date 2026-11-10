// Step 7: every consecutive stop pair of a route needs a bus path over effective arcs (4.8, 4.9).
// Routes with an UPSERT_TRANSIT_ROUTE are always checked. Base routes are checked when a
// direction operation exists, and a pair is reported only when the base network could route it,
// so bad base data never blocks an unrelated save.
import type { PatchSet } from '@simtj/contracts';
import { arcsOf, baseEffectiveNetwork, type EffectiveNetwork } from '../effective-network.js';
import { BusReachability, buildArcGraph } from '../graph.js';
import type { NetworkContext } from '../network-context.js';
import { makeIssue, type ValidationIssue } from './issue.js';

export function transitIssues(
  patchSet: PatchSet,
  ctx: NetworkContext,
  effective: EffectiveNetwork,
): ValidationIssue[] {
  const upsertOpIds = new Map<string, string>();
  let hasDirectionOperation = false;
  for (const operation of patchSet.operations) {
    if (operation.type === 'UPSERT_TRANSIT_ROUTE')
      upsertOpIds.set(operation.routeId, operation.opId);
    if (operation.type === 'REVERSE_DIRECTION' || operation.type === 'SET_EDGE_DIRECTION') {
      hasDirectionOperation = true;
    }
  }

  const after = new BusReachability(buildArcGraph(arcsOf(ctx, effective)));
  const before = new BusReachability(buildArcGraph(arcsOf(ctx, baseEffectiveNetwork(ctx))));
  const issues: ValidationIssue[] = [];

  for (const route of effective.transitRoutes.values()) {
    const opId = upsertOpIds.get(route.routeId);
    if (opId === undefined && !hasDirectionOperation) continue;
    for (let i = 0; i + 1 < route.stopIds.length; i += 1) {
      const fromStopId = route.stopIds[i];
      const toStopId = route.stopIds[i + 1];
      if (fromStopId === undefined || toStopId === undefined) continue;
      const fromEdge = ctx.stops.get(fromStopId)?.edgeId;
      const toEdge = ctx.stops.get(toStopId)?.edgeId;
      if (fromEdge === undefined || toEdge === undefined) continue;
      if (after.routable(fromEdge, toEdge)) continue;
      if (opId === undefined && !before.routable(fromEdge, toEdge)) continue;
      issues.push(
        makeIssue(
          'TRANSIT_ROUTE_UNROUTABLE',
          `Route ${route.routeId} has no bus path from stop ${fromStopId} to stop ${toStopId}.`,
          { opId, affectedIds: [route.routeId, fromStopId, toStopId] },
        ),
      );
    }
  }
  return issues;
}
