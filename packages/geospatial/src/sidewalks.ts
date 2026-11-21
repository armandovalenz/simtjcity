// Reader and validator for `sidewalks.geojson` (sidewalk-geometry proposal G-3).
//
// The document shape is owned by `@simtj/contracts` (`SidewalksFeatureCollection`, DC-46).
// This reader adds the three checks the contract does not enforce (DC-46, "Not enforced"):
//   1. every `hostEdgeId` resolves in the revision's `NetworkIdIndex`,
//   2. feature IDs are unique,
//   3. an `sw:` ID embeds the feature's own `hostEdgeId` and side.
// It also checks that the document belongs to the expected network revision.
//
// The data is decorative. A document that fails any check is reported as failed, never partly
// used: the consumer falls back to its own behaviour (product.md truthfulness rule 7).
import { parseContract, type SidewalksFeatureCollection } from '@simtj/contracts';

/** Why a sidewalks document was refused. The ids name the offending features, at most `MAX_REPORTED_IDS`. */
export type SidewalksFailureCode =
  | 'SCHEMA_INVALID'
  | 'NETWORK_REVISION_MISMATCH'
  | 'DUPLICATE_FEATURE_ID'
  | 'SIDEWALK_ID_MISMATCH'
  | 'UNKNOWN_HOST_EDGE';

/** What a document holds, by `source`. */
export interface SidewalksCounts {
  readonly total: number;
  readonly sidewalks: number;
  readonly crossings: number;
  readonly bySource: Readonly<Record<string, number>>;
}

export type SidewalksReadResult =
  | {
      readonly ok: true;
      readonly collection: SidewalksFeatureCollection;
      readonly counts: SidewalksCounts;
    }
  | {
      readonly ok: false;
      readonly code: SidewalksFailureCode;
      readonly ids: readonly string[];
    };

/** What the reader needs to know about the revision the document should belong to. */
export interface SidewalksReadContext {
  readonly networkRevisionId: string;
  /** `NetworkIdIndex.edgeIds` of that revision. */
  readonly edgeIds: Iterable<string>;
}

/** Longest list of offending feature ids a failure carries. */
export const MAX_REPORTED_IDS = 20;

const SIDEWALK_ID = /^sw:(.+):([LR])$/;
const SIDE_LETTER = { LEFT: 'L', RIGHT: 'R' } as const;

const fail = (code: SidewalksFailureCode, ids: readonly string[] = []): SidewalksReadResult => ({
  ok: false,
  code,
  ids: ids.slice(0, MAX_REPORTED_IDS),
});

/**
 * Parses and checks a decoded `sidewalks.geojson`. Checks run in a fixed order, and the first
 * failing check decides the code, so a consumer sees the same result for the same input.
 */
export function readSidewalks(raw: unknown, context: SidewalksReadContext): SidewalksReadResult {
  const parsed = parseContract('SidewalksFeatureCollection', raw);
  if (!parsed.ok) return fail('SCHEMA_INVALID');
  const collection = parsed.value;
  if (collection.networkRevisionId !== context.networkRevisionId) {
    return fail('NETWORK_REVISION_MISMATCH');
  }
  const edgeIds = new Set(context.edgeIds);
  const seen = new Set<string>();
  const duplicates: string[] = [];
  const mismatched: string[] = [];
  const unknownHost: string[] = [];
  const bySource: Record<string, number> = {};
  let sidewalks = 0;
  let crossings = 0;
  for (const feature of collection.features) {
    if (seen.has(feature.id)) duplicates.push(feature.id);
    seen.add(feature.id);
    const { properties } = feature;
    bySource[properties.source] = (bySource[properties.source] ?? 0) + 1;
    if (properties.kind === 'crossing') {
      crossings += 1;
      continue;
    }
    sidewalks += 1;
    const { hostEdgeId, side } = properties;
    if (hostEdgeId !== undefined) {
      if (!edgeIds.has(hostEdgeId)) unknownHost.push(feature.id);
      const match = SIDEWALK_ID.exec(feature.id);
      // `sw:` IDs only: the contract has already tied the ID prefix to the source.
      if (
        match !== null &&
        (match[1] !== hostEdgeId || side === undefined || match[2] !== SIDE_LETTER[side])
      ) {
        mismatched.push(feature.id);
      }
    }
  }
  if (duplicates.length > 0) return fail('DUPLICATE_FEATURE_ID', duplicates);
  if (mismatched.length > 0) return fail('SIDEWALK_ID_MISMATCH', mismatched);
  if (unknownHost.length > 0) return fail('UNKNOWN_HOST_EDGE', unknownHost);
  return {
    ok: true,
    collection,
    counts: { total: collection.features.length, sidewalks, crossings, bySource },
  };
}
