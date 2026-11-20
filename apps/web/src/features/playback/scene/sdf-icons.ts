// SDF icons for the arrows and signal heads (design "Scene layers"), rasterized here without a
// canvas so the same code runs in jsdom tests and in the browser. Each icon is a union of convex
// polygons, a circle or a ring in a unit square; the signed distance is computed brute force once
// at mount (32 by 32 pixels, 9 icons). `addImage(..., { sdf: true })` then lets `icon-color` paint
// them, so the shape stays readable without color (Requirement 9.4).
import { APPEARANCES, type Appearance, type ArrowVariant } from '@simtj/playback';

export const ICON_SIZE = 32;
const RADIUS = 6;
const CUTOFF = 0.25;

type P = readonly [number, number];
type Shape = (x: number, y: number) => boolean;

const inConvex =
  (poly: readonly P[]): Shape =>
  (x, y) => {
    let sign = 0;
    for (let i = 0; i < poly.length; i += 1) {
      const a = poly[i] as P;
      const b = poly[(i + 1) % poly.length] as P;
      const cross = (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]);
      if (cross !== 0) {
        const s = cross > 0 ? 1 : -1;
        if (sign !== 0 && s !== sign) return false;
        sign = s;
      }
    }
    return true;
  };
const union =
  (...shapes: Shape[]): Shape =>
  (x, y) =>
    shapes.some((s) => s(x, y));
const rect = (x0: number, y0: number, x1: number, y1: number): Shape =>
  inConvex([
    [x0, y0],
    [x1, y0],
    [x1, y1],
    [x0, y1],
  ]);
const disc =
  (cx: number, cy: number, r: number): Shape =>
  (x, y) =>
    Math.hypot(x - cx, y - cy) <= r;

/** Arrow shapes point up (north); the layer rotates them by the lane bearing. */
const ARROW_SHAPES: Readonly<Record<ArrowVariant, Shape>> = {
  straight: union(
    inConvex([
      [0.5, 0.05],
      [0.18, 0.42],
      [0.82, 0.42],
    ]),
    rect(0.4, 0.4, 0.6, 0.95),
  ),
  left: union(
    inConvex([
      [0.05, 0.38],
      [0.42, 0.14],
      [0.42, 0.62],
    ]),
    rect(0.4, 0.3, 0.6, 0.95),
    rect(0.4, 0.3, 0.6, 0.46),
  ),
  right: union(
    inConvex([
      [0.95, 0.38],
      [0.58, 0.14],
      [0.58, 0.62],
    ]),
    rect(0.4, 0.3, 0.6, 0.95),
  ),
  mixed: union(
    inConvex([
      [0.5, 0.04],
      [0.28, 0.3],
      [0.72, 0.3],
    ]),
    inConvex([
      [0.04, 0.5],
      [0.3, 0.3],
      [0.3, 0.7],
    ]),
    inConvex([
      [0.96, 0.5],
      [0.7, 0.3],
      [0.7, 0.7],
    ]),
    rect(0.4, 0.3, 0.6, 0.95),
  ),
};

const HEAD_SHAPES: Readonly<Record<Appearance, Shape>> = {
  red: rect(0.18, 0.18, 0.82, 0.82),
  yellow: inConvex([
    [0.5, 0.12],
    [0.9, 0.84],
    [0.1, 0.84],
  ]),
  green: disc(0.5, 0.5, 0.36),
  off: (x, y) => {
    const d = Math.hypot(x - 0.5, y - 0.5);
    return d <= 0.38 && d >= 0.22;
  },
  unknown: inConvex([
    [0.5, 0.08],
    [0.92, 0.5],
    [0.5, 0.92],
    [0.08, 0.5],
  ]),
};

export interface SdfIcon {
  readonly width: number;
  readonly height: number;
  /** RGBA bytes; the distance field is in the alpha channel (Mapbox SDF convention). */
  readonly data: Uint8Array;
}

/** Brute-force signed distance in pixels (positive outside), mapped to alpha. */
export function rasterizeSdf(shape: Shape, size: number = ICON_SIZE): SdfIcon {
  const inside = new Uint8Array(size * size);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1)
      inside[y * size + x] = shape((x + 0.5) / size, (y + 0.5) / size) ? 1 : 0;
  }
  const data = new Uint8Array(size * size * 4);
  const reach = Math.ceil(RADIUS);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const here = inside[y * size + x] === 1;
      let best = RADIUS;
      for (let dy = -reach; dy <= reach; dy += 1) {
        for (let dx = -reach; dx <= reach; dx += 1) {
          const nx = x + dx;
          const ny = y + dy;
          const other =
            nx < 0 || ny < 0 || nx >= size || ny >= size ? false : inside[ny * size + nx] === 1;
          if (other !== here) best = Math.min(best, Math.hypot(dx, dy));
        }
      }
      // Distance to the nearest opposite pixel, signed: negative inside.
      const d = here ? -best : best;
      const alpha = Math.max(0, Math.min(255, Math.round(255 * (1 - (d / RADIUS + CUTOFF)))));
      const i = (y * size + x) * 4;
      data[i] = 255;
      data[i + 1] = 255;
      data[i + 2] = 255;
      data[i + 3] = alpha;
    }
  }
  return { width: size, height: size, data };
}

export const arrowImageId = (variant: ArrowVariant): string => `scene-arrow-${variant}`;
export const headImageId = (appearance: Appearance): string => `scene-head-${appearance}`;

/** Every icon the scene registers, keyed by image id. */
export function buildSceneIcons(): ReadonlyMap<string, SdfIcon> {
  const icons = new Map<string, SdfIcon>();
  for (const variant of Object.keys(ARROW_SHAPES) as ArrowVariant[]) {
    icons.set(arrowImageId(variant), rasterizeSdf(ARROW_SHAPES[variant]));
  }
  for (const appearance of APPEARANCES) {
    icons.set(headImageId(appearance), rasterizeSdf(HEAD_SHAPES[appearance]));
  }
  return icons;
}
