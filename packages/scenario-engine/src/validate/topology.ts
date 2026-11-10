// Step 6: a junction that had both an incoming and an outgoing vehicle arc in the base network
// and lost either one in the Effective_Network is a dead end (10.4).
import {
  arcsOf,
  baseEffectiveNetwork,
  type Arc,
  type EffectiveNetwork,
} from '../effective-network.js';
import type { NetworkContext } from '../network-context.js';
import { makeIssue, type ValidationIssue } from './issue.js';

interface Degree {
  incoming: number;
  outgoing: number;
}

function degrees(arcs: readonly Arc[]): Map<string, Degree> {
  const result = new Map<string, Degree>();
  const at = (junctionId: string): Degree => {
    let degree = result.get(junctionId);
    if (degree === undefined) {
      degree = { incoming: 0, outgoing: 0 };
      result.set(junctionId, degree);
    }
    return degree;
  };
  for (const arc of arcs) {
    if (!arc.allowsVehicles) continue;
    at(arc.from).outgoing += 1;
    at(arc.to).incoming += 1;
  }
  return result;
}

function compare(a: string, b: string): number {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}

export function topologyIssues(
  ctx: NetworkContext,
  effective: EffectiveNetwork,
): ValidationIssue[] {
  const base = baseEffectiveNetwork(ctx);
  const before = degrees(arcsOf(ctx, base));
  const after = degrees(arcsOf(ctx, effective));
  const changedEdges = [...ctx.edges.values()].filter(
    (info) =>
      info.canonicalEdgeId === info.edgeId &&
      (effective.direction.get(info.edgeId) ?? info.baseDirection) !==
        (base.direction.get(info.edgeId) ?? info.baseDirection),
  );
  const issues: ValidationIssue[] = [];
  for (const junctionId of [...before.keys()].sort(compare)) {
    const was = before.get(junctionId);
    const now = after.get(junctionId) ?? { incoming: 0, outgoing: 0 };
    if (was === undefined || was.incoming === 0 || was.outgoing === 0) continue;
    if (now.incoming > 0 && now.outgoing > 0) continue;
    const incident = changedEdges
      .filter((info) => info.fromJunctionId === junctionId || info.toJunctionId === junctionId)
      .map((info) => info.edgeId)
      .sort(compare);
    issues.push(
      makeIssue(
        'TOPOLOGY_DEAD_END',
        `Junction ${junctionId} would have no ${now.incoming === 0 ? 'incoming' : 'outgoing'} road for vehicles.`,
        { affectedIds: [junctionId, ...incident] },
      ),
    );
  }
  return issues;
}
