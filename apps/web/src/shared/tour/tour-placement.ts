// Pure geometry for the guided tour: the spotlight hole around the anchor and the card position.
// The card goes below the anchor, flips above it, then tries the right and left sides, and is
// centred in the viewport when nothing fits or there is no anchor. Every result is clamped so the
// card stays `EDGE_PX` inside the viewport whenever it is small enough to fit.

export const TOUR_GAP_PX = 12;
export const TOUR_EDGE_PX = 8;
/** Space between the anchor's box and the spotlight hole. */
export const TOUR_SPOTLIGHT_PAD_PX = 6;

export interface TourRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export interface TourSize {
  readonly width: number;
  readonly height: number;
}

export interface TourPoint {
  readonly left: number;
  readonly top: number;
}

export type TourSide = 'below' | 'above' | 'right' | 'left' | 'center';

export interface TourPlacement extends TourPoint {
  readonly side: TourSide;
}

function clamp(value: number, min: number, max: number): number {
  // When the card is wider than the viewport, `max < min`: pin it to the leading edge.
  return Math.max(min, Math.min(value, max));
}

/** The anchor's box grown by the spotlight padding and clipped to the viewport. */
export function spotlightRect(anchor: TourRect, viewport: TourSize): TourRect {
  const left = Math.max(0, anchor.left - TOUR_SPOTLIGHT_PAD_PX);
  const top = Math.max(0, anchor.top - TOUR_SPOTLIGHT_PAD_PX);
  const right = Math.min(viewport.width, anchor.left + anchor.width + TOUR_SPOTLIGHT_PAD_PX);
  const bottom = Math.min(viewport.height, anchor.top + anchor.height + TOUR_SPOTLIGHT_PAD_PX);
  return { left, top, width: Math.max(0, right - left), height: Math.max(0, bottom - top) };
}

export function placeTourCard(
  anchor: TourRect | null,
  card: TourSize,
  viewport: TourSize,
): TourPlacement {
  const maxLeft = viewport.width - card.width - TOUR_EDGE_PX;
  const maxTop = viewport.height - card.height - TOUR_EDGE_PX;
  const center: TourPlacement = {
    side: 'center',
    left: clamp((viewport.width - card.width) / 2, TOUR_EDGE_PX, maxLeft),
    top: clamp((viewport.height - card.height) / 2, TOUR_EDGE_PX, maxTop),
  };
  if (anchor === null) return center;
  const hole = spotlightRect(anchor, viewport);
  const centredX = clamp(hole.left + hole.width / 2 - card.width / 2, TOUR_EDGE_PX, maxLeft);
  const centredY = clamp(hole.top + hole.height / 2 - card.height / 2, TOUR_EDGE_PX, maxTop);
  const below = hole.top + hole.height + TOUR_GAP_PX;
  if (below + card.height + TOUR_EDGE_PX <= viewport.height) {
    return { side: 'below', left: centredX, top: below };
  }
  const above = hole.top - TOUR_GAP_PX - card.height;
  if (above >= TOUR_EDGE_PX) return { side: 'above', left: centredX, top: above };
  const right = hole.left + hole.width + TOUR_GAP_PX;
  if (right + card.width + TOUR_EDGE_PX <= viewport.width) {
    return { side: 'right', left: right, top: centredY };
  }
  const left = hole.left - TOUR_GAP_PX - card.width;
  if (left >= TOUR_EDGE_PX) return { side: 'left', left, top: centredY };
  return center;
}
