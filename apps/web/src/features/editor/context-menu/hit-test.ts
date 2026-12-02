// What a click or right-click on the map hits (Requirement 32.1, #308). Pure over the
// Feature_Index and, for the layers the Feature_Index does not hold, over what the map reports as
// rendered under the pointer. Map overlays sit on top of the road network, so a drawn overlay wins
// over the road under it. Priority:
//   1. a bus stop marker,
//   2. a transit route line,
//   3. a trip line,
//   4. an intersection or road segment (the same rule as a plain left click, `clickToEvent`),
//   5. a zone (last: its fill covers a whole area, so it only answers where nothing else does).
// Only what is rendered counts: `queryRenderedFeatures` reports nothing for a hidden layer, so a
// hidden overlay never shadows a road segment, and a road with no overlay on it selects as before.
// A bus route line runs along the road segments it serves, so with the Pointer tool those road
// segments answer as the route. The road tools (Roads, Directions, Signals) pass
// `prefer: 'network'`, which puts the road segment or intersection right after the bus stop, so
// every road segment stays reachable from the map. Nothing found is `null`: an empty map gets no
// custom menu.
import type { FeatureIndex } from '@simtj/geospatial';
import { clickToEvent } from '../map/interactions';
import { AUX_LAYER, LAYER } from '../map/layer-ids';
import type { MapPort, PixelPoint } from '../map/map-port';
import type { MenuTarget } from './menu-model';
/** Half the side of the pixel box searched around the pointer for markers and thin lines. */
export const PICK_HALF_PX = 6;
/** A right-click that moves this many pixels or more between press and release is a drag. */
export const DRAG_THRESHOLD_PX = 4;
/** Pure: whether a press-to-release movement is still a click. */
export function isClick(
  down: { readonly x: number; readonly y: number },
  up: { readonly x: number; readonly y: number },
): boolean {
  return Math.hypot(up.x - down.x, up.y - down.y) < DRAG_THRESHOLD_PX;
}
export interface HitInput {
  readonly featureIndex: FeatureIndex;
  readonly networkRevisionId: string;
  readonly lngLat: { readonly lng: number; readonly lat: number };
  readonly point: PixelPoint;
  readonly toleranceMeters: number;
  readonly port: Pick<MapPort, 'queryRenderedFeatures'>;
  /** `network`: road segments and intersections before routes and trip lines. Default `overlays`. */
  readonly prefer?: 'overlays' | 'network';
}
/** The layers each overlay kind is drawn with, in hit priority order. */
export const STOP_LAYERS: readonly string[] = [LAYER.stops];
export const ROUTE_LAYERS: readonly string[] = [LAYER.routesLine];
export const LINE_LAYERS: readonly string[] = [AUX_LAYER.desireSolid, AUX_LAYER.desireDashed];
export const ZONE_LAYERS: readonly string[] = [
  AUX_LAYER.zonesHatch,
  AUX_LAYER.zonesInternalOutline,
  AUX_LAYER.zonesSurroundingOutline,
];
function rendered(
  port: HitInput['port'],
  point: PixelPoint,
  layers: readonly string[],
): string | null {
  const box: readonly [PixelPoint, PixelPoint] = [
    { x: point.x - PICK_HALF_PX, y: point.y - PICK_HALF_PX },
    { x: point.x + PICK_HALF_PX, y: point.y + PICK_HALF_PX },
  ];
  const fid = port.queryRenderedFeatures?.(box, { layers })[0]?.properties['fid'];
  return typeof fid === 'string' ? fid : null;
}
function networkAt(input: HitInput): MenuTarget | null {
  const click = clickToEvent(
    input.featureIndex,
    input.networkRevisionId,
    input.lngLat,
    input.toleranceMeters,
  );
  if (click?.type !== 'select') return null;
  const kind = click.selection.kind;
  return kind === 'edge' || kind === 'junction' ? { kind, id: click.selection.id } : null;
}
export function hitTestTarget(input: HitInput): MenuTarget | null {
  const stop = rendered(input.port, input.point, STOP_LAYERS);
  if (stop !== null) return { kind: 'stop', id: stop };
  const networkFirst = input.prefer === 'network' ? networkAt(input) : null;
  if (networkFirst !== null) return networkFirst;
  const route = rendered(input.port, input.point, ROUTE_LAYERS);
  if (route !== null) return { kind: 'route', id: route };
  const line = rendered(input.port, input.point, LINE_LAYERS);
  if (line !== null) return { kind: 'desireLine', id: line };
  const network = input.prefer === 'network' ? null : networkAt(input);
  if (network !== null) return network;
  const zone = rendered(input.port, input.point, ZONE_LAYERS);
  return zone === null ? null : { kind: 'zone', id: zone };
}
/** The item a Pointer-tool left click selects when it is a map overlay, else `null` (#308). */
export function overlayTargetAt(input: HitInput): MenuTarget | null {
  const target = hitTestTarget(input);
  return target === null || target.kind === 'edge' || target.kind === 'junction' ? null : target;
}
