// What a right-click hits (Requirement 32.1). Pure over the Feature_Index and, for the layers the
// Feature_Index does not hold, over what the map reports as rendered under the pointer. Priority:
// a bus stop marker, then an intersection or road segment (the same rule as a left click), then a
// trip line, then a zone. Nothing found is `null`: an empty map gets no custom menu.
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
}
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
export function hitTestTarget(input: HitInput): MenuTarget | null {
  const stop = rendered(input.port, input.point, [LAYER.stops]);
  if (stop !== null) return { kind: 'stop', id: stop };
  const click = clickToEvent(
    input.featureIndex,
    input.networkRevisionId,
    input.lngLat,
    input.toleranceMeters,
  );
  if (click?.type === 'select') {
    const kind = click.selection.kind;
    if (kind === 'edge' || kind === 'junction') return { kind, id: click.selection.id };
  }
  const line = rendered(input.port, input.point, [AUX_LAYER.desireSolid, AUX_LAYER.desireDashed]);
  if (line !== null) return { kind: 'desireLine', id: line };
  const zone = rendered(input.port, input.point, [
    AUX_LAYER.zonesHatch,
    AUX_LAYER.zonesInternalOutline,
    AUX_LAYER.zonesSurroundingOutline,
  ]);
  return zone === null ? null : { kind: 'zone', id: zone };
}
