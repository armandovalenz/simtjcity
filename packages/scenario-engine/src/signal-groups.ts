// Joined traffic signals: several junctions that share one signal program (`tlsId`). The runner
// accepts REMOVE_TRAFFIC_SIGNAL on one member; netconvert then regenerates a default program for
// the remaining members under the same program ID, so their phases are unknown until the run, and
// the runner rejects SET_SIGNAL_PHASE on them (SIGNAL_CONFLICT). The groups come from the optional
// `NetworkContext.signalProgramIds`; without it nothing is known and nothing is guessed.
import type { PatchSet } from '@simtj/contracts';
import type { NetworkContext } from './network-context.js';

/** The other signalized junctions that share the signal program of `junctionId`. */
export function signalGroupMates(ctx: NetworkContext, junctionId: string): string[] {
  const programs = ctx.signalProgramIds;
  const program = programs?.get(junctionId);
  if (programs === undefined || program === undefined) return [];
  const mates: string[] = [];
  for (const [other, otherProgram] of programs) {
    if (other !== junctionId && otherProgram === program && ctx.junctions.get(other)?.signalized) {
      mates.push(other);
    }
  }
  return mates.sort();
}

/**
 * The junctions whose signal stays but whose program is reset because a member of their group has
 * a REMOVE_TRAFFIC_SIGNAL in `patchSet`. A junction that is itself removed is not included.
 */
export function resetSignalJunctionIds(ctx: NetworkContext, patchSet: PatchSet): Set<string> {
  const removed = new Set<string>();
  for (const operation of patchSet.operations) {
    if (operation.type === 'REMOVE_TRAFFIC_SIGNAL') removed.add(operation.junctionId);
  }
  const reset = new Set<string>();
  for (const junctionId of removed) {
    for (const mate of signalGroupMates(ctx, junctionId)) {
      if (!removed.has(mate)) reset.add(mate);
    }
  }
  return reset;
}

/** The mates of `junctionId` that have a SET_SIGNAL_PHASE in `patchSet`. */
export function groupPhaseEditJunctionIds(
  ctx: NetworkContext,
  patchSet: PatchSet,
  junctionId: string,
): string[] {
  const edited = new Set<string>();
  for (const operation of patchSet.operations) {
    if (operation.type === 'SET_SIGNAL_PHASE') edited.add(operation.junctionId);
  }
  return signalGroupMates(ctx, junctionId).filter((mate) => edited.has(mate));
}
