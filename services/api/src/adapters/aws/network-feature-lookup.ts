// Production `NetworkFeatureLookup` for the recommendation-targets validator (spin-agent-
// delegation task 4a.2, requirements 23 and 24). It resolves a road segment, an intersection
// or a traffic signal in one network revision from the revision's `roads.geojson`, the same
// document the planning agent's network tools read, so a name the agent copied from a tool
// result equals what this lookup returns. Nothing here invents a name: a feature without a
// street name has no `displayName`.
//
// Naming rules (design "Place references in recommendations"):
//   - ROAD_SEGMENT: `displayName` is the street name. `crossStreets` is offered only when
//     that name is shared by more than one road segment of the revision (ambiguous) and
//     the other named streets at the two ends are one or two names; otherwise it is absent
//     and a target must not carry it.
//   - INTERSECTION: `displayName` is the distinct street names of the road segments that
//     meet at the junction, sorted, joined by `INTERSECTION_NAME_SEPARATOR`. The separator
//     is neutral on purpose: names are never translated, and a connector word such as "y"
//     or "and" would belong to one locale.
//   - TRAFFIC_SIGNAL: the junction whose id is the `tlsId` and that is signalized; named as
//     its intersection.
import { networkRoadsKey } from '@simtj/contracts';
import { RoadsFeatureCollectionSchema, type RoadsFeatureCollection } from '@simtj/geospatial';
import type { Blob } from '../../ports/blob.js';
import type {
  NetworkFeatureFacts,
  NetworkFeatureLookup,
} from '../../domain/recommendation-targets.js';

export const INTERSECTION_NAME_SEPARATOR = ' / ';

const MAX_CROSS_STREETS = 2;

interface Index {
  readonly edgeName: ReadonlyMap<string, string | undefined>;
  readonly edgeEnds: ReadonlyMap<string, readonly [string, string]>;
  readonly junctionIds: ReadonlySet<string>;
  readonly signalized: ReadonlySet<string>;
  /** Names of the road segments that touch each junction, own order. */
  readonly junctionNames: ReadonlyMap<string, readonly string[]>;
  readonly nameCount: ReadonlyMap<string, number>;
}

function indexOf(roads: RoadsFeatureCollection): Index {
  const edgeName = new Map<string, string | undefined>();
  const edgeEnds = new Map<string, readonly [string, string]>();
  const junctionIds = new Set<string>();
  const signalized = new Set<string>();
  const junctionNames = new Map<string, string[]>();
  const nameCount = new Map<string, number>();
  const touch = (junctionId: string, name: string | undefined): void => {
    const names = junctionNames.get(junctionId) ?? [];
    if (name !== undefined) names.push(name);
    junctionNames.set(junctionId, names);
  };
  for (const feature of roads.features) {
    const { properties } = feature;
    if (properties.kind === 'edge') {
      edgeName.set(feature.id, properties.name);
      edgeEnds.set(feature.id, [properties.fromJunctionId, properties.toJunctionId]);
      if (properties.name !== undefined) {
        nameCount.set(properties.name, (nameCount.get(properties.name) ?? 0) + 1);
      }
      touch(properties.fromJunctionId, properties.name);
      touch(properties.toJunctionId, properties.name);
    } else if (properties.kind === 'junction') {
      junctionIds.add(feature.id);
      if (properties.signalized) signalized.add(feature.id);
    }
  }
  return { edgeName, edgeEnds, junctionIds, signalized, junctionNames, nameCount };
}

const distinctSorted = (names: readonly string[]): string[] => [...new Set(names)].sort();

function junctionFacts(index: Index, junctionId: string): NetworkFeatureFacts {
  const names = distinctSorted(index.junctionNames.get(junctionId) ?? []);
  return names.length === 0 ? {} : { displayName: names.join(INTERSECTION_NAME_SEPARATOR) };
}

function segmentFacts(index: Index, edgeId: string): NetworkFeatureFacts {
  const name = index.edgeName.get(edgeId);
  if (name === undefined) return {};
  const ends = index.edgeEnds.get(edgeId);
  if ((index.nameCount.get(name) ?? 0) < 2 || ends === undefined) return { displayName: name };
  const others = distinctSorted(
    ends.flatMap((junctionId) =>
      (index.junctionNames.get(junctionId) ?? []).filter((other) => other !== name),
    ),
  );
  return others.length >= 1 && others.length <= MAX_CROSS_STREETS
    ? { displayName: name, crossStreets: others }
    : { displayName: name };
}

/**
 * A lookup for one study area of one project. Each network revision is read at most once.
 * A revision that has no `roads.geojson` in the area, or whose document does not parse,
 * resolves nothing (`null`), so a target naming it is rejected as unresolved.
 */
export function createNetworkFeatureLookup(args: {
  readonly blob: Blob;
  readonly projectId: string;
  readonly areaId: string;
}): NetworkFeatureLookup {
  const cache = new Map<string, Promise<Index | null>>();
  const load = (networkRevisionId: string): Promise<Index | null> => {
    let pending = cache.get(networkRevisionId);
    if (pending === undefined) {
      pending = (async (): Promise<Index | null> => {
        const stored = await args.blob.get(
          networkRoadsKey({
            projectId: args.projectId,
            areaId: args.areaId,
            networkRevisionId,
          }),
        );
        if (stored === null) return null;
        let raw: unknown;
        try {
          raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(stored.bytes));
        } catch {
          return null;
        }
        const parsed = RoadsFeatureCollectionSchema.safeParse(raw);
        if (!parsed.success || parsed.data.networkRevisionId !== networkRevisionId) return null;
        return indexOf(parsed.data);
      })();
      cache.set(networkRevisionId, pending);
    }
    return pending;
  };
  return async (networkRevisionId, kind, id) => {
    const index = await load(networkRevisionId);
    if (index === null) return null;
    switch (kind) {
      case 'ROAD_SEGMENT':
        return index.edgeName.has(id) ? segmentFacts(index, id) : null;
      case 'INTERSECTION':
        return index.junctionIds.has(id) ? junctionFacts(index, id) : null;
      case 'TRAFFIC_SIGNAL':
        return index.signalized.has(id) ? junctionFacts(index, id) : null;
    }
  };
}
