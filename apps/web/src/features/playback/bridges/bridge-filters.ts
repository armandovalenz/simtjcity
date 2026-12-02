// No double drawing. Where our deck draws a bridge, the basemap's own bridge road lines and casings
// are filtered out of the 3D style, and our ground lanes, markings and arrows of the network edges
// lifted onto a deck are filtered out of the ground scene. Labels and shields are symbol layers and
// are never touched. Every filter we set is combined with the layer's own one and restored on
// removal; a style reload or a scene remount that brings the original filter back is re-masked.
import { SCENE_LAYER_IDS } from '@simtj/playback';
import { DECK_ROAD_CLASSES } from './bridge-chains';

/**
 * Pure. Whether a filter is in expression syntax (port of the style spec's `isExpressionFilter`), so
 * our addition is written in the same syntax: the two cannot be mixed in one filter.
 */
export function isExpressionFilter(filter: unknown): boolean {
  if (filter === true || filter === false) return true;
  if (!Array.isArray(filter) || filter.length === 0) return false;
  const f = filter as unknown[];
  switch (f[0]) {
    case 'has':
      return f.length >= 2 && f[1] !== '$id' && f[1] !== '$type';
    case 'in':
      return f.length >= 3 && (typeof f[1] !== 'string' || Array.isArray(f[2]));
    case '!in':
    case '!has':
    case 'none':
      return false;
    case '==':
    case '!=':
    case '>':
    case '>=':
    case '<':
    case '<=':
      return f.length !== 3 || Array.isArray(f[1]) || Array.isArray(f[2]);
    case 'any':
    case 'all':
      return f.slice(1).every((x) => typeof x === 'boolean' || isExpressionFilter(x));
    default:
      return true;
  }
}

const CLASSES = [...DECK_ROAD_CLASSES].sort();

/** Pure. The layer's filter, minus the road bridges our deck draws. */
export function withoutDeckBridges(original: unknown): unknown {
  if (original !== undefined && original !== null && !isExpressionFilter(original)) {
    return ['all', original, ['any', ['!=', 'brunnel', 'bridge'], ['!in', 'class', ...CLASSES]]];
  }
  const notDeck = [
    '!',
    ['all', ['==', ['get', 'brunnel'], 'bridge'], ['in', ['get', 'class'], ['literal', CLASSES]]],
  ];
  return original === undefined || original === null ? notDeck : ['all', original, notDeck];
}

interface StyleLayerLike {
  id: string;
  type: string;
  source?: unknown;
  'source-layer'?: unknown;
}

/** Pure. The basemap line layers (road lines and casings) drawn from the transportation layer. */
export function basemapBridgeLineIds(layers: readonly StyleLayerLike[], source: string): string[] {
  return layers
    .filter(
      (l) =>
        l.type === 'line' &&
        l.source === source &&
        l['source-layer'] === 'transportation' &&
        !l.id.startsWith('scene-') &&
        !l.id.startsWith('simtj-'),
    )
    .map((l) => l.id);
}

/** Pure. The vector source the style's transportation layer comes from, or null. */
export function transportationSource(layers: readonly StyleLayerLike[]): string | null {
  const l = layers.find(
    (x) => x['source-layer'] === 'transportation' && typeof x.source === 'string',
  );
  return l === undefined ? null : (l.source as string);
}

/** Lane ids the scene uses for an edge (`<edgeId>_<index>`), with a margin for sidewalk and bike lanes. */
export function laneIdsOf(edgeId: string, laneCount: number): string[] {
  const n = Math.min(12, Math.max(1, Math.round(laneCount)) + 3);
  return Array.from({ length: n }, (_, i) => `${edgeId}_${String(i)}`);
}

/** Pure. Scene layer id to the filter that hides the given edges' ground drawing. */
export function sceneMaskFilters(
  edges: ReadonlyMap<string, number>,
): Map<string, (original: unknown) => unknown> {
  const out = new Map<string, (original: unknown) => unknown>();
  if (edges.size === 0) return out;
  const edgeIds = [...edges.keys()].sort();
  const laneIds = edgeIds.flatMap((id) => laneIdsOf(id, edges.get(id) ?? 1));
  const not = (prop: string, ids: readonly string[]): unknown => [
    '!',
    ['in', ['get', prop], ['literal', ids]],
  ];
  const combine =
    (mask: unknown) =>
    (original: unknown): unknown =>
      original === undefined || original === null ? mask : ['all', original, mask];
  const lanes = combine(not('featureId', laneIds));
  out.set(SCENE_LAYER_IDS.surfaceLane, lanes);
  out.set(SCENE_LAYER_IDS.surfaceAux, lanes);
  out.set(SCENE_LAYER_IDS.markingSolid, combine(not('edgeId', edgeIds)));
  out.set(SCENE_LAYER_IDS.markingDashed, combine(not('edgeId', edgeIds)));
  out.set(SCENE_LAYER_IDS.arrows, combine(not('laneId', laneIds)));
  return out;
}

export interface FilterMap {
  getLayer(id: string): unknown;
  getFilter(id: string): unknown;
  setFilter(id: string, filter: unknown): unknown;
}

/**
 * Filter overrides that survive a layer being removed and re-added with its original filter: call
 * `sync()` on `styledata`. `restore()` puts every original back.
 */
export function createFilterOverrides(map: FilterMap): {
  set(targets: ReadonlyMap<string, (original: unknown) => unknown>): void;
  sync(): void;
  restore(): void;
  applied(): ReadonlyMap<string, unknown>;
} {
  let targets = new Map<string, (original: unknown) => unknown>();
  const originals = new Map<string, unknown>();
  const applied = new Map<string, string>();
  const appliedValue = new Map<string, unknown>();
  const key = (f: unknown): string => JSON.stringify(f ?? null);
  const apply = (id: string, make: (original: unknown) => unknown): void => {
    if (map.getLayer(id) === undefined) return;
    const current = map.getFilter(id);
    if (applied.get(id) === key(current)) return;
    // The layer holds a filter we did not set: it is the original (a reload or a remount).
    originals.set(id, current);
    const next = make(current);
    map.setFilter(id, next);
    applied.set(id, key(map.getFilter(id)));
    appliedValue.set(id, next);
  };
  const reset = (id: string): void => {
    if (map.getLayer(id) !== undefined && applied.get(id) === key(map.getFilter(id))) {
      map.setFilter(id, originals.get(id) ?? null);
    }
    originals.delete(id);
    applied.delete(id);
    appliedValue.delete(id);
  };
  return {
    set(next) {
      for (const id of [...applied.keys()]) {
        if (!next.has(id)) reset(id);
      }
      // A changed mask must be recomputed from the original, not from our last filter.
      for (const [id, make] of next) {
        const original = originals.get(id);
        if (applied.has(id) && map.getLayer(id) !== undefined) {
          const value = make(original);
          map.setFilter(id, value);
          applied.set(id, key(map.getFilter(id)));
          appliedValue.set(id, value);
        } else {
          apply(id, make);
        }
      }
      targets = new Map(next);
    },
    sync() {
      for (const [id, make] of targets) apply(id, make);
    },
    restore() {
      for (const id of [...applied.keys()]) reset(id);
      targets = new Map();
    },
    applied: () => appliedValue,
  };
}
