// Reachability over effective arcs (design "graph.ts"). The adjacency is built once per call,
// and one breadth-first search runs per distinct source stop edge, memoized for the call.
import type { Arc } from './effective-network.js';

export interface ArcGraph {
  readonly arcs: readonly Arc[];
  /** Arc IDs leaving each junction. */
  readonly outgoing: ReadonlyMap<string, readonly Arc[]>;
  /** Arcs whose `edgeId` is the key. */
  readonly byEdge: ReadonlyMap<string, readonly Arc[]>;
}

export function buildArcGraph(arcs: readonly Arc[]): ArcGraph {
  const outgoing = new Map<string, Arc[]>();
  const byEdge = new Map<string, Arc[]>();
  for (const arc of arcs) {
    const out = outgoing.get(arc.from);
    if (out === undefined) outgoing.set(arc.from, [arc]);
    else out.push(arc);
    const edge = byEdge.get(arc.edgeId);
    if (edge === undefined) byEdge.set(arc.edgeId, [arc]);
    else edge.push(arc);
  }
  return { arcs, outgoing, byEdge };
}

/** Bus-path queries between stop edges over one graph; each source edge is searched once. */
export class BusReachability {
  private readonly memo = new Map<string, ReadonlySet<string>>();

  constructor(private readonly graph: ArcGraph) {}

  /** Arc IDs reachable from the bus arcs of `edgeId`, including those start arcs. */
  private reachableFrom(edgeId: string): ReadonlySet<string> {
    const cached = this.memo.get(edgeId);
    if (cached !== undefined) return cached;
    const seen = new Set<string>();
    const queue: Arc[] = [];
    for (const arc of this.graph.byEdge.get(edgeId) ?? []) {
      if (arc.allowsBus) {
        seen.add(arc.arcId);
        queue.push(arc);
      }
    }
    for (let head = 0; head < queue.length; head += 1) {
      const current = queue[head];
      if (current === undefined) break;
      for (const next of this.graph.outgoing.get(current.to) ?? []) {
        if (next.allowsBus && !seen.has(next.arcId)) {
          seen.add(next.arcId);
          queue.push(next);
        }
      }
    }
    this.memo.set(edgeId, seen);
    return seen;
  }

  /** True when a bus path leads from an arc of `fromEdgeId` to an arc of `toEdgeId`. */
  routable(fromEdgeId: string, toEdgeId: string): boolean {
    const reached = this.reachableFrom(fromEdgeId);
    return (this.graph.byEdge.get(toEdgeId) ?? []).some(
      (arc) => arc.allowsBus && reached.has(arc.arcId),
    );
  }
}
