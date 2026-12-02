// Shared validator for the places a recommendation names (spin-agent-delegation 2.0,
// requirements 23 and 24). The schema checks the shape and bounds of `targets[]`. This
// function checks them against data: every target resolves in the stated network revision,
// its `displayName` equals the network data, and every `displayName` appears in the
// recommendation text, so the sentence and the structured list agree. A mismatch rejects the
// recommendation; nothing here repairs a name or an id.
import type { RecommendationTarget } from '@simtj/contracts';

/** What the network data says about one feature: its name, and the streets at its ends. */
export interface NetworkFeatureFacts {
  /** Street name, or for an intersection the names of the streets that meet there. */
  readonly displayName?: string;
  /** Streets at the two ends of a road segment, when the name alone is ambiguous. */
  readonly crossStreets?: readonly string[];
}

/** Resolves a feature in a network revision; null when the revision or the id is unknown. */
export type NetworkFeatureLookup = (
  networkRevisionId: string,
  kind: RecommendationTarget['kind'],
  id: string,
) => Promise<NetworkFeatureFacts | null>;

export const TARGET_REJECTIONS = [
  /** `networkRevisionId` is not the revision the recommendation was made on. */
  'REVISION_MISMATCH',
  /** The id does not resolve in the revision. */
  'UNRESOLVED_TARGET',
  /** `displayName` or `crossStreets` differ from the network data (or invent a missing name). */
  'NAME_MISMATCH',
  /** A `displayName` does not appear in the recommendation text. */
  'NAME_NOT_IN_TEXT',
] as const;
export type TargetRejection = (typeof TARGET_REJECTIONS)[number];

export type TargetValidation =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly reason: TargetRejection;
      /** Index in `targets` of the first rejected target. */
      readonly index: number;
    };

function sameStrings(a: readonly string[], b: readonly string[] | undefined): boolean {
  if (b === undefined || a.length !== b.length) return false;
  const left = [...a].sort();
  const right = [...b].sort();
  return left.every((value, i) => value === right[i]);
}

/**
 * Checks `targets` against `lookup` and `text`, in order, and returns the first rejection.
 * `networkRevisionId` is the revision the recommendation is about. An empty list is valid:
 * a recommendation about the whole scenario names no place.
 */
export async function validateRecommendationTargets(args: {
  readonly targets: readonly RecommendationTarget[];
  readonly text: string;
  readonly networkRevisionId: string;
  readonly lookup: NetworkFeatureLookup;
}): Promise<TargetValidation> {
  for (const [index, target] of args.targets.entries()) {
    const reject = (reason: TargetRejection): TargetValidation => ({ ok: false, reason, index });
    if (target.networkRevisionId !== args.networkRevisionId) return reject('REVISION_MISMATCH');
    let facts: NetworkFeatureFacts | null;
    try {
      facts = await args.lookup(target.networkRevisionId, target.kind, target.id);
    } catch {
      return reject('UNRESOLVED_TARGET');
    }
    if (facts === null) return reject('UNRESOLVED_TARGET');
    if (target.displayName !== facts.displayName) return reject('NAME_MISMATCH');
    if (
      target.crossStreets !== undefined &&
      !sameStrings(target.crossStreets, facts.crossStreets)
    ) {
      return reject('NAME_MISMATCH');
    }
    if (target.displayName !== undefined && !args.text.includes(target.displayName)) {
      return reject('NAME_NOT_IN_TEXT');
    }
  }
  return { ok: true };
}
