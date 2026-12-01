// Joined traffic signals (Requirement 31). Several intersections can share one signal program.
// The simulation accepts REMOVE_TRAFFIC_SIGNAL at one of them: the others lose the shared program
// and netconvert regenerates a default one under the same ID, so their phases are unknown until
// the run and a phase edit on them is rejected (SIGNAL_CONFLICT). The editor therefore warns
// before the removal and stops phase editing on the others after it. The rule below is the
// runner's (`patch/traffic_signals.py`, `_is_joined`), read from the `tlsId` of the loaded
// `NetworkGeometry` junctions. Without that artifact the editor cannot know, and says so.
import type { PatchSet } from '@simtj/contracts';
import { signalGroupMates, type NetworkContext } from '@simtj/scenario-engine';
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
/**
 * Pure: the signal program (`tlsId`) of every signalized junction, for the scenario engine's
 * `withSignalPrograms`. The engine finds the group mates from it.
 */
export function signalProgramIds(index: GeometryIndex): ReadonlyMap<string, string> {
  const out = new Map<string, string>();
  for (const junction of index.geometry.junctions) {
    if (junction.tlsId !== null) out.set(junction.junctionId, junction.tlsId);
  }
  return out;
}

/** `unknown` when the revision has no `NetworkGeometry`: no detection is possible. */
export type RemovalCheck = 'ok' | 'joined' | 'unknown';
// `joined`: removable, but the other intersections of the group get a default program.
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

/**
 * Pure: the junctions whose signal cannot be removed right now because another intersection that
 * shares its program has a timing edit. The runner would reject that combination.
 */
export function removalBlockedJunctionIds(ctx: NetworkContext, patchSet: PatchSet): Set<string> {
  const out = new Set<string>();
  for (const operation of patchSet.operations) {
    if (operation.type !== 'SET_SIGNAL_PHASE') continue;
    for (const mate of signalGroupMates(ctx, operation.junctionId)) out.add(mate);
  }
  return out;
}
