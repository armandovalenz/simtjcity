// Bridge controller (map-bound). On `idle`, throttled, it reads the bridge road pieces of the
// current extent from the basemap's vector source (`querySourceFeatures`, in memory only: no tile
// is copied, cached or stored), builds the pure bridge model, and when the chain set, the matched
// edges, the zoom band or the ground change, it rebuilds the Bridge_Layer meshes and the height
// field that lifts vehicles and congestion ribbons. It also keeps the basemap's own bridge lines
// and our ground lanes under the decks filtered out, and the layer in its place in the order.
import { SCENE_LAYER_IDS } from '@simtj/playback';
import type { LngLat } from '../layers/placement';
import { LAYER_IDS } from '../layers/layer-ids';
import { tolerateRemovedMap } from '../layers/map-removed';
import type { RawBridgeFeature } from './bridge-chains';
import {
  basemapBridgeLineIds,
  createFilterOverrides,
  sceneMaskFilters,
  transportationSource,
  withoutDeckBridges,
} from './bridge-filters';
import { localFrame, pointInRings, toXY, type XY } from './bridge-geo';
import { EMPTY_FIELD, type BridgeHeightField, type MatchEdge } from './bridge-match';
import { buildBridgeMeshes } from './bridge-mesh';
import {
  buildBridgeModel,
  chainBaseline,
  modelHeightField,
  type BridgeModel,
} from './bridge-model';
import {
  BRIDGE_LAYER_ID,
  BRIDGE_MIN_ZOOM,
  createBridgeLayer,
  SUN_DIRECTION,
  type BridgeLayer,
} from './bridge-layer';

/** Minimum time between two model builds (ms). */
export const BRIDGE_THROTTLE_MS = 800;
const MAX_WATER_POLYGONS = 300;

/** Bridge road pieces (OpenMapTiles `transportation`). */
export const BRIDGE_QUERY_FILTER = ['==', ['get', 'brunnel'], 'bridge'] as const;
/** Ground slip roads: approach candidates for interchange stacking (`bridge-approach.ts`). */
export const APPROACH_QUERY_FILTER = [
  'all',
  ['==', ['get', 'ramp'], 1],
  ['!=', ['get', 'brunnel'], 'bridge'],
  ['!=', ['get', 'brunnel'], 'tunnel'],
] as const;

interface QueriedFeature {
  geometry: { type: string; coordinates: unknown };
  properties: Record<string, unknown> | null;
  _x?: number;
  _y?: number;
  _z?: number;
}

export interface BridgeMap {
  getStyle(): { layers: readonly { id: string; type: string; source?: unknown }[] } | undefined;
  getZoom(): number;
  getLayer(id: string): unknown;
  addLayer(layer: BridgeLayer, beforeId?: string): unknown;
  removeLayer(id: string): unknown;
  moveLayer(id: string, beforeId?: string): unknown;
  getFilter(id: string): unknown;
  setFilter(id: string, filter: unknown): unknown;
  querySourceFeatures(
    source: string,
    params: { sourceLayer: string; filter?: unknown },
  ): readonly QueriedFeature[];
  on(type: 'idle' | 'styledata', fn: () => void): unknown;
  off(type: 'idle' | 'styledata', fn: () => void): unknown;
  triggerRepaint(): unknown;
}

export interface BridgeStats {
  features: number;
  chains: number;
  /** Of `chains`, the ground slip-road approaches (interchange stacking). */
  approaches: number;
  matchedEdges: number;
  piers: number;
  triangles: number;
  vertices: number;
  /** Time of the last build: query, model and meshes, in ms (the GPU upload is in the layer). */
  buildMs: number;
  builds: number;
  capped: boolean;
}

export interface BridgeControllerOptions {
  map: BridgeMap;
  /** Study area bounding box centre: the scene origin. */
  origin: LngLat;
  /** Ground height (terrain, exaggerated, metres) at a point; `null` while the terrain is off. */
  ground: () => ((p: LngLat) => number | undefined) | null;
  onField: (field: BridgeHeightField) => void;
  onStats?: (stats: BridgeStats) => void;
  onError: (e: unknown) => void;
  nowMs?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

export interface BridgeController {
  setEdges(edges: readonly MatchEdge[]): void;
  /** The terrain was toggled or new terrain tiles arrived: heights are recomputed on the next build. */
  invalidateGround(): void;
  stats(): BridgeStats;
  layer(): BridgeLayer;
  model(): BridgeModel | null;
  dispose(): void;
}

function anchorFor(map: BridgeMap): string | undefined {
  for (const id of [
    LAYER_IDS.congestion,
    SCENE_LAYER_IDS.markingSolid,
    LAYER_IDS.highlight,
    LAYER_IDS.buildings,
    LAYER_IDS.pedestrians,
    LAYER_IDS.vehicles,
    LAYER_IDS.telemetry,
  ]) {
    if (map.getLayer(id) !== undefined) return id;
  }
  return map.getStyle()?.layers.find((l) => l.type === 'symbol')?.id;
}

const zoomBand = (zoom: number): number => (zoom < 14 ? 0 : zoom < 16 ? 1 : 2);
const stepFor = (band: number): number => (band === 0 ? 10 : band === 1 ? 5 : 3);

export function mountBridges(o: BridgeControllerOptions): BridgeController {
  const { map } = o;
  const nowMs = o.nowMs ?? (() => performance.now());
  const setTimer = o.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const clearTimer =
    o.clearTimer ??
    ((h: unknown) => {
      clearTimeout(h as ReturnType<typeof setTimeout>);
    });
  const frame = localFrame(o.origin[0], o.origin[1]);
  const layer = createBridgeLayer({ origin: o.origin, onError: o.onError, nowMs });
  const basemap = createFilterOverrides(map);
  const scene = createFilterOverrides(map);
  let edges: readonly MatchEdge[] = [];
  let lastKey = '';
  let groundVersion = 0;
  let version = 0;
  let model: BridgeModel | null = null;
  let timer: unknown = null;
  let lastRun = -Infinity;
  let disposed = false;
  let stats: BridgeStats = {
    features: 0,
    chains: 0,
    approaches: 0,
    matchedEdges: 0,
    piers: 0,
    triangles: 0,
    vertices: 0,
    buildMs: 0,
    builds: 0,
    capped: false,
  };

  const report = (e: unknown): void => {
    o.onError(e);
  };

  function ensureOrder(): void {
    const layers = map.getStyle()?.layers;
    if (layers === undefined) return;
    const index = layers.findIndex((l) => l.id === BRIDGE_LAYER_ID);
    if (index < 0) return;
    const want = anchorFor(map);
    if (want !== undefined && want !== BRIDGE_LAYER_ID && layers[index + 1]?.id !== want) {
      map.moveLayer(BRIDGE_LAYER_ID, want);
    }
  }

  function query(source: string): { features: RawBridgeFeature[]; water: XY[][][] } {
    const convert =
      (approach: boolean) =>
      (f: QueriedFeature): RawBridgeFeature => ({
        geometry: f.geometry,
        properties: f.properties,
        ...(typeof f._z === 'number' && typeof f._x === 'number' && typeof f._y === 'number'
          ? { tile: { z: f._z, x: f._x, y: f._y } }
          : {}),
        ...(approach ? { approach: true } : {}),
      });
    // Bridges first: the feature cap keeps them over approach candidates.
    const features: RawBridgeFeature[] = [
      ...map
        .querySourceFeatures(source, { sourceLayer: 'transportation', filter: BRIDGE_QUERY_FILTER })
        .map(convert(false)),
      ...map
        .querySourceFeatures(source, {
          sourceLayer: 'transportation',
          filter: APPROACH_QUERY_FILTER,
        })
        .map(convert(true)),
    ];
    const water: XY[][][] = [];
    for (const f of map.querySourceFeatures(source, { sourceLayer: 'water' })) {
      if (water.length >= MAX_WATER_POLYGONS) break;
      const g = f.geometry;
      const polys =
        g.type === 'Polygon'
          ? [g.coordinates as number[][][]]
          : g.type === 'MultiPolygon'
            ? (g.coordinates as number[][][][])
            : [];
      for (const poly of polys) {
        water.push(poly.map((ring) => ring.map((p) => toXY(frame, [p[0] ?? 0, p[1] ?? 0]))));
      }
    }
    return { features, water };
  }

  function waterTest(polys: readonly XY[][][]): (p: XY) => boolean {
    const boxes = polys.map((rings) => {
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const q of rings[0] ?? []) {
        minX = Math.min(minX, q[0]);
        minY = Math.min(minY, q[1]);
        maxX = Math.max(maxX, q[0]);
        maxY = Math.max(maxY, q[1]);
      }
      return [minX, minY, maxX, maxY] as const;
    });
    return (p) =>
      polys.some((rings, i) => {
        const b = boxes[i] as readonly [number, number, number, number];
        return (
          p[0] >= b[0] && p[0] <= b[2] && p[1] >= b[1] && p[1] <= b[3] && pointInRings(p, rings)
        );
      });
  }

  function run(): void {
    timer = null;
    if (disposed) return;
    lastRun = nowMs();
    try {
      const style = map.getStyle();
      if (style === undefined) return;
      const source = transportationSource(style.layers);
      const zoom = map.getZoom();
      if (source === null || zoom < BRIDGE_MIN_ZOOM) {
        // No deck drawn here: the basemap keeps its own bridges, our ground lanes come back, and
        // nothing is lifted onto a deck that is not drawn.
        basemap.restore();
        scene.restore();
        if (lastKey !== '') {
          lastKey = '';
          model = null;
          layer.setMeshes(null);
          o.onField(EMPTY_FIELD);
        }
        return;
      }
      const started = nowMs();
      const { features, water } = query(source);
      const built = buildBridgeModel({ features, edges, frame, zoom });
      const band = zoomBand(zoom);
      const matched = [...built.lifts.keys()].sort().join(',');
      const key = `${built.key}|${matched}|${String(band)}|${String(groundVersion)}`;
      if (key === lastKey) return;
      lastKey = key;
      model = built;
      const sampler = o.ground();
      const ground = sampler === null ? null : (p: LngLat): number => sampler(p) ?? 0;
      const baseline = chainBaseline(built, ground);
      version += 1;
      const field = modelHeightField(built, baseline, version);
      const meshes = buildBridgeMeshes({
        frame,
        decks: built.decks,
        profiles: built.profiles,
        lifts: [...built.lifts.values()],
        baseline,
        chainIndex: built.decks.map((_, i) => i),
        ground: ground ?? (() => 0),
        isWater: waterTest(water),
        step: stepFor(band),
        sun: SUN_DIRECTION,
      });
      layer.setMeshes(meshes);
      // Our deck draws these bridges now: hide the basemap's lines for them, and our ground lanes.
      const style2 = map.getStyle();
      basemap.set(
        new Map(
          built.chains.length === 0 || style2 === undefined
            ? []
            : basemapBridgeLineIds(style2.layers, source).map((id) => [id, withoutDeckBridges]),
        ),
      );
      scene.set(
        sceneMaskFilters(new Map([...built.lifts.values()].map((l) => [l.edgeId, l.laneCount]))),
      );
      stats = {
        features: built.stats.features,
        chains: built.chains.length,
        approaches: built.stats.approaches,
        matchedEdges: built.lifts.size,
        piers: meshes.stats.piers,
        triangles: meshes.stats.triangles,
        vertices: meshes.stats.vertices,
        buildMs: nowMs() - started,
        builds: stats.builds + 1,
        capped: built.stats.capped,
      };
      o.onField(field);
      o.onStats?.(stats);
      map.triggerRepaint();
    } catch (e) {
      report(e);
    }
  }

  function schedule(): void {
    if (disposed || timer !== null) return;
    const wait = Math.max(0, lastRun + BRIDGE_THROTTLE_MS - nowMs());
    timer = setTimer(run, wait);
  }

  const onIdle = (): void => {
    schedule();
  };
  const onStyleData = (): void => {
    try {
      ensureOrder();
      basemap.sync();
      scene.sync();
    } catch (e) {
      report(e);
    }
  };

  map.addLayer(layer, anchorFor(map));
  map.on('idle', onIdle);
  map.on('styledata', onStyleData);
  schedule();

  return {
    setEdges(next) {
      edges = next;
      schedule();
    },
    invalidateGround() {
      // The next `idle` (it follows the terrain tiles) rebuilds with the new ground.
      groundVersion += 1;
    },
    stats: () => stats,
    layer: () => layer,
    model: () => model,
    dispose() {
      if (disposed) return;
      disposed = true;
      if (timer !== null) clearTimer(timer);
      timer = null;
      o.onField(EMPTY_FIELD);
      tolerateRemovedMap(() => {
        map.off('idle', onIdle);
        map.off('styledata', onStyleData);
        basemap.restore();
        scene.restore();
        if (map.getLayer(BRIDGE_LAYER_ID) !== undefined) map.removeLayer(BRIDGE_LAYER_ID);
      });
    },
  };
}
