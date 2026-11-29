// Structured refusal reasons for a Helper draft (the reply says why, not only which items).
// Numbers come from the network (`applyPatchSet`), never from the validator's message text.
import type { NetworkIdIndex, PatchSet } from '@simtj/contracts';
import type { RoadsFeatureCollection } from '@simtj/geospatial';
import { applyPatchSet, baseEffectiveNetwork, buildNetworkContext } from '@simtj/scenario-engine';
import type { RefusalReason } from './helper-proposal-messages.js';
import type { PatchSetIssue } from './patch-set-validation.js';

const CODE_SHAPE = /^[A-Z][A-Z0-9_]{0,39}$/;
/** A log-safe code: an upper-case identifier, anything else is `UNRECOGNIZED`. */
export const safeIssueCode = (code: string): string =>
  CODE_SHAPE.test(code) ? code : 'UNRECOGNIZED';

const sum = (phases: ReadonlyMap<string, number> | undefined): number | undefined => {
  if (phases === undefined) return undefined;
  let total = 0;
  for (const seconds of phases.values()) total += seconds;
  return total;
};

/** Cycle seconds per signalized junction, after the patch set and before it. */
function cycleFacts(
  patchSet: PatchSet,
  index: NetworkIdIndex,
  roads: RoadsFeatureCollection,
): ((junctionId: string) => { resulting?: number; original?: number }) | undefined {
  try {
    const built = buildNetworkContext(index, roads);
    if (!built.ok) return undefined;
    const after = applyPatchSet(built.context, patchSet).phaseDurations;
    const before = baseEffectiveNetwork(built.context).phaseDurations;
    return (junctionId) => {
      const resulting = sum(after.get(junctionId));
      const original = sum(before.get(junctionId));
      return {
        ...(resulting === undefined ? {} : { resulting }),
        ...(original === undefined ? {} : { original }),
      };
    };
  } catch {
    return undefined;
  }
}

/** Reasons for the ERROR issues of the validator. */
export function reasonsFromIssues(
  errors: readonly PatchSetIssue[],
  patchSet: PatchSet,
  index: NetworkIdIndex,
  roads: RoadsFeatureCollection,
): RefusalReason[] {
  const facts = errors.some((issue) => issue.code === 'SIGNAL_CYCLE_OUT_OF_RANGE')
    ? cycleFacts(patchSet, index, roads)
    : undefined;
  return errors.map((issue) => {
    const code = safeIssueCode(issue.code);
    const ids = [...issue.affectedIds];
    const junctionId = ids[0];
    if (code !== 'SIGNAL_CYCLE_OUT_OF_RANGE' || facts === undefined || junctionId === undefined) {
      return { code, ids };
    }
    const { resulting, original } = facts(junctionId);
    return {
      code,
      ids: [junctionId],
      ...(resulting === undefined ? {} : { resultingCycleSeconds: resulting }),
      ...(original === undefined ? {} : { originalCycleSeconds: original }),
    };
  });
}
