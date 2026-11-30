// Joined traffic signals (Requirement 31, SIGNAL_CLUSTER_UNSUPPORTED). The simulation rejects
// REMOVE_TRAFFIC_SIGNAL at an intersection whose signal program is shared with another
// intersection or has an ID of its own: the program cannot be removed in part. The rule below is
// the runner's (`patch/traffic_signals.py`, `_is_joined`), read from the `tlsId` of the loaded
// `NetworkGeometry` junctions. Without that artifact the editor cannot know, and says so.
import type { GeometryIndex } from './network-geometry';
/**
 * Pure: the junctions whose signal is joined. A junction is joined when its `tlsId` differs from
 * its own ID, or when another junction has the same `tlsId`.
 */
export function joinedSignalJunctionIds(index: GeometryIndex): ReadonlySet<string> {
  const perProgram = new Map<string, number>();
  for (const junction of index.geometry.junctions) {
    if (junction.tlsId === null) continue;
    perProgram.set(junction.tlsId, (perProgram.get(junction.tlsId) ?? 0) + 1);
  }
  const out = new Set<string>();
  for (const junction of index.geometry.junctions) {
    const tlsId = junction.tlsId;
    if (tlsId === null) continue;
    if (tlsId !== junction.junctionId || (perProgram.get(tlsId) ?? 0) > 1) {
      out.add(junction.junctionId);
    }
  }
  return out;
}
/** `unknown` when the revision has no `NetworkGeometry`: no detection is possible. */
export type RemovalCheck = 'ok' | 'joined' | 'unknown';
/**
 * Pure: whether the signal of `junctionId` can be removed. A signal added in this draft has no
 * program yet, so removing it only cancels the addition.
 */
export function removalCheck(
  junctionId: string,
  baseSignalized: boolean,
  joined: ReadonlySet<string> | null,
): RemovalCheck {
  if (!baseSignalized) return 'ok';
  if (joined === null) return 'unknown';
  return joined.has(junctionId) ? 'joined' : 'ok';
}
