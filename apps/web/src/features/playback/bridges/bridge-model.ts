// The bridge model (pure): tile features and network edges in, chains, profiles, edge lifts and the
// deck specs out. The map-bound controller calls this on idle; everything here is deterministic.
import { stackApproaches } from './bridge-approach';
import {
  buildBridgeChains,
  chainSetKey,
  type BridgeChain,
  type ChainStats,
  type RawBridgeFeature,
} from './bridge-chains';
import { toLngLat, toXY, type LngLat, type LocalFrame, type XY } from './bridge-geo';
import {
  classRoadWidth,
  createHeightField,
  LANE_WIDTH_METERS,
  matchEdges,
  type BridgeHeightField,
  type ChainBaseline,
  type EdgeLift,
  type MatchEdge,
} from './bridge-match';
import { resolveProfiles, type ChainProfile } from './bridge-profile';
import type { DeckSpec } from './bridge-mesh';

export interface BridgeModel {
  readonly key: string;
  readonly frame: LocalFrame;
  readonly chains: readonly BridgeChain[];
  readonly profiles: readonly ChainProfile[];
  readonly lifts: ReadonlyMap<string, EdgeLift>;
  readonly decks: readonly DeckSpec[];
  readonly stats: ChainStats & { readonly matchedEdges: number; readonly approaches: number };
}

export interface ModelInput {
  readonly features: readonly RawBridgeFeature[];
  readonly edges: readonly MatchEdge[];
  readonly frame: LocalFrame;
  readonly zoom: number;
  /** The queried extent `[west, south, east, north]`; ends near its edge are not grounded. */
  readonly bounds?: readonly [number, number, number, number];
}

/** Pure. */
export function buildBridgeModel(input: ModelInput): BridgeModel {
  const built = buildBridgeChains(input.features, input.frame, { zoom: input.zoom });
  // Interchange stacking: ground slip roads that carry a flyover ramp down become approaches.
  const chains = stackApproaches(built.chains, input.frame);
  const approaches = chains.filter((c) => c.approach).length;
  const stats = {
    ...built.stats,
    chains: chains.length,
    vertices: chains.reduce((n, c) => n + c.xy.length, 0),
  };
  let bounds: { minX: number; minY: number; maxX: number; maxY: number } | undefined;
  if (input.bounds !== undefined) {
    const [w, s, e, n] = input.bounds;
    const a = toXY(input.frame, [w, s]);
    const b = toXY(input.frame, [e, n]);
    bounds = { minX: a[0], minY: a[1], maxX: b[0], maxY: b[1] };
  }
  const profiles = resolveProfiles(chains, { bounds });
  const match = matchEdges(input.edges, chains, input.frame);
  const decks: DeckSpec[] = chains.map((chain, i) => {
    const lanes = match.chainLanes[i] ?? 0;
    const roadWidth = lanes > 0 ? lanes * LANE_WIDTH_METERS : classRoadWidth(chain);
    return {
      chain,
      profile: profiles[i] as ChainProfile,
      roadWidth,
      lanes: lanes > 0 ? lanes : Math.max(1, Math.round(roadWidth / LANE_WIDTH_METERS)),
      solid: chain.approach,
    };
  });
  return {
    key: chainSetKey(chains),
    frame: input.frame,
    chains,
    profiles,
    lifts: match.lifts,
    decks,
    stats: { ...stats, matchedEdges: match.lifts.size, approaches },
  };
}

/**
 * Pure. Ground under each chain: the straight line between the ground heights at its two ends, so a
 * deck stays level over a river channel the terrain model dips into.
 */
export function chainBaseline(
  model: Pick<BridgeModel, 'chains' | 'frame'>,
  ground: ((p: LngLat) => number) | null,
): ChainBaseline {
  if (ground === null) return () => 0;
  const ends = model.chains.map((c) => {
    const a = ground(toLngLat(model.frame, c.xy[0] as XY));
    const b = ground(toLngLat(model.frame, c.xy[c.xy.length - 1] as XY));
    return [a, b, c.length] as const;
  });
  return (chain, s) => {
    const e = ends[chain];
    if (e === undefined) return 0;
    const f = e[2] > 0 ? Math.min(1, Math.max(0, s / e[2])) : 0;
    return e[0] + (e[1] - e[0]) * f;
  };
}

/** Pure. The height field for vehicles and the congestion ribbons. */
export function modelHeightField(
  model: BridgeModel,
  baseline: ChainBaseline,
  version: number,
): BridgeHeightField {
  return createHeightField(model.lifts, model.profiles, baseline, model.frame, version);
}
