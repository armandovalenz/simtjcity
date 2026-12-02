// Congestion flow ribbons: the CPU buffers of the batched mesh (no Three.js, no WebGL). One ribbon per
// lane strip of every drivable edge, all in a single set of typed arrays so the layer draws them in
// one call. The class of an edge (color, opacity) is `colorForValue` / `opacityForValue` / `levelForValue`
// of the SAME ramp the legend reads, so the drawn color and the legend cannot disagree (5.6, PB-10).
import {
  buildRibbon,
  colorForValue,
  DEFAULT_CONGESTION_RAMP,
  flowStyleFor,
  hexToRgb01,
  isInternalEdgeId,
  laneStrips,
  levelForValue,
  opacityForValue,
  type ColorRamp,
  type Pos,
} from '@simtj/playback';
import type { RoadsIndex } from '../session/roads';
import { isEdgeMetricName, type EdgeMetrics } from './congestion-layer';
import { densifyLngLat } from '../bridges/bridge-geo';

export interface FlowBuffers {
  readonly vertexCount: number;
  /** WGS84 `[longitude, latitude]` per vertex, interleaved. Converted to scene metres by the layer. */
  readonly lngLat: Float64Array;
  /** `[u metres along travel, v across -1..1]` per vertex. */
  readonly uv: Float32Array;
  /** sRGB `[r, g, b, opacity]` per vertex: the legend color, exactly, and the level's body opacity. */
  readonly color: Float32Array;
  /** `[rate m/s, spacing m, pulse 0..1, animated 0|1]` per vertex. */
  readonly flow: Float32Array;
  /** `[east, north]` per vertex: metres moved per metre of extra half width (zoom widening). */
  readonly spread: Float32Array;
  readonly indices: Uint32Array;
  /** Drivable edges that got at least one ribbon, and the ribbons (lane strips) drawn. */
  readonly edgeCount: number;
  readonly ribbonCount: number;
  /** Ribbons that carry flow (an edge with data) and ribbons that are static ("No data"). */
  readonly animatedRibbons: number;
  /** Per vertex: the index in `edgeIds` of the edge it belongs to (bridge lift lookup). */
  readonly edgeOfVertex: Uint32Array;
  readonly edgeIds: readonly string[];
}

export interface FlowBufferOptions {
  /** Edges on a bridge deck: densified so the ribbon follows the deck's height profile. */
  readonly densify?: ReadonlySet<string>;
}

export function buildFlowBuffers(
  roads: RoadsIndex,
  metrics: EdgeMetrics,
  ramp: ColorRamp = DEFAULT_CONGESTION_RAMP,
  options: FlowBufferOptions = {},
): FlowBuffers {
  const metric = isEdgeMetricName(ramp.metric) ? ramp.metric : 'occupancyPercent';
  const byEdge = new Map(metrics.items.map((item) => [item.edgeId, item]));
  const lngLat: number[] = [];
  const uv: number[] = [];
  const color: number[] = [];
  const flow: number[] = [];
  const spread: number[] = [];
  const indices: number[] = [];
  const edgeOf: number[] = [];
  const edgeIds: string[] = [];
  let edgeCount = 0;
  let ribbonCount = 0;
  let animatedRibbons = 0;
  for (const f of roads.features) {
    if (f.kind !== 'edge' || f.geometry.type !== 'LineString') continue;
    // Junction-internal lanes (`:J1_0`) get no ribbon: crossing ribbons inside an intersection are a tangle.
    if (isInternalEdgeId(f.id)) continue;
    const item = byEdge.get(f.id);
    // Footways and the like are not roads a car drives on: no ribbon unless the run measured them.
    if (f.allowsVehicles === false && item === undefined) continue;
    const value = item?.[metric];
    const level = levelForValue(ramp, value);
    const [r, g, b] = hexToRgb01(colorForValue(ramp, value));
    const opacity = opacityForValue(ramp, value);
    const style = flowStyleFor(level, ramp.levels.length, item?.meanSpeedMps);
    const coords = f.geometry.coordinates as readonly Pos[];
    const line = options.densify?.has(f.id) === true ? densifyLngLat(coords, 4) : coords;
    const edgeIndex = edgeIds.length;
    let drawn = false;
    for (const strip of laneStrips(f.laneCount ?? 1)) {
      const ribbon = buildRibbon(line, strip.widthMeters, strip.offsetMeters);
      if (ribbon === null) continue;
      const base = lngLat.length / 2;
      ribbon.positions.forEach((p, i) => {
        lngLat.push(p[0], p[1]);
        uv.push(ribbon.u[i] as number, ribbon.v[i] as number);
        color.push(r, g, b, opacity);
        flow.push(style.rateMps, style.spacingMeters, style.pulse, style.animated ? 1 : 0);
        spread.push(ribbon.spread[2 * i] as number, ribbon.spread[2 * i + 1] as number);
        edgeOf.push(edgeIndex);
      });
      for (const index of ribbon.indices) indices.push(base + index);
      ribbonCount += 1;
      if (style.animated) animatedRibbons += 1;
      drawn = true;
    }
    if (drawn) {
      edgeCount += 1;
      edgeIds.push(f.id);
    }
  }
  return {
    vertexCount: lngLat.length / 2,
    lngLat: Float64Array.from(lngLat),
    uv: Float32Array.from(uv),
    color: Float32Array.from(color),
    flow: Float32Array.from(flow),
    spread: Float32Array.from(spread),
    indices: Uint32Array.from(indices),
    edgeCount,
    ribbonCount,
    animatedRibbons,
    edgeOfVertex: Uint32Array.from(edgeOf),
    edgeIds,
  };
}
