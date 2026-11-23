// The map side of the vehicle card's placement (Requirement 27.10): projection, the map's frame
// event and the canvas rectangle. Kept apart from the card so the card is tested over a fake host.
import type { Insets, LngLat } from '@simtj/playback';
import type { MlMap } from '../../../shared/map/maplibre';
import type { CardAnchorHost } from './VehicleCard';

/**
 * The part of the canvas covered by elements marked `data-card-avoid="left|right|top|bottom"` inside
 * the same map frame: the player bar, the floating panels and the status chips (Requirement 29.3).
 * Each side takes the largest cover of the elements marked for it.
 */
export function measureInsets(canvas: HTMLCanvasElement): Insets {
  const r = canvas.getBoundingClientRect();
  const insets = { left: 0, top: 0, right: 0, bottom: 0 };
  const root = canvas.closest('[data-card-frame]') ?? document;
  for (const el of root.querySelectorAll<HTMLElement>('[data-card-avoid]')) {
    const b = el.getBoundingClientRect();
    if (b.width <= 0 || b.height <= 0) continue;
    switch (el.dataset['cardAvoid']) {
      case 'left':
        insets.left = Math.max(insets.left, b.right - r.left);
        break;
      case 'right':
        insets.right = Math.max(insets.right, r.right - b.left);
        break;
      case 'top':
        insets.top = Math.max(insets.top, b.bottom - r.top);
        break;
      case 'bottom':
        insets.bottom = Math.max(insets.bottom, r.bottom - b.top);
        break;
      default:
        break;
    }
  }
  return insets;
}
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
    insets: () => measureInsets(map.getCanvas()),
    nowMs,
    reducedMotion,
  };
}
