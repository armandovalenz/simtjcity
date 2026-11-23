// The map side of the vehicle card's placement (Requirement 27.10): projection, the map's frame
// event and the canvas rectangle. Kept apart from the card so the card is tested over a fake host.
import type { LngLat } from '@simtj/playback';
import type { MlMap } from '../../../shared/map/maplibre';
import type { CardAnchorHost } from './VehicleCard';

export function createCardAnchorHost(
  map: MlMap,
  nowMs: () => number,
  reducedMotion: () => boolean,
): CardAnchorHost {
  return {
    project: (p: LngLat) => map.project([p[0], p[1]]),
    // `render` fires for every frame the map draws: the playback loop's repaint while playing, and
    // every camera move, so the card also follows a pan or a zoom while the replay is paused.
    onFrame: (fn) => {
      map.on('render', fn);
      return () => {
        map.off('render', fn);
      };
    },
    rect: () => {
      const r = map.getCanvas().getBoundingClientRect();
      return { left: r.left, top: r.top, w: r.width, h: r.height };
    },
    nowMs,
    reducedMotion,
  };
}
