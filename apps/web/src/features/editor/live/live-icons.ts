// Runtime SDF icons of the live vehicles: top-down silhouettes pointing north. The shapes are
// polygons rasterized here (no canvas, so it also runs in jsdom) and turned into a signed distance
// field in the alpha channel, which lets the symbol layer tint (`icon-color`) and outline
// (`icon-halo-*`) them. The class mapping is a pure, total function over any `vehicleType` value.
import type { MapPort } from '../map/map-port';

export const LIVE_ICON_CLASSES = ['car', 'motorcycle', 'truck', 'bus', 'generic'] as const;
export type LiveIconClass = (typeof LIVE_ICON_CLASSES)[number];

/** Lower-case `vehicleType` values per class. Anything else (or absent) is `generic`. */
export const LIVE_ICON_TYPES: Readonly<
  Record<Exclude<LiveIconClass, 'generic'>, readonly string[]>
> = Object.freeze({
  car: ['passenger', 'taxi', 'car'],
  motorcycle: ['motorcycle'],
  truck: ['truck', 'delivery', 'trailer'],
  bus: ['bus', 'coach'],
});

export const LIVE_ICON_COLOR: Readonly<Record<LiveIconClass, string>> = Object.freeze({
  car: '#1a73e8',
  motorcycle: '#9334e6',
  truck: '#e37400',
  bus: '#188038',
  generic: '#5f6368',
});

export const liveIconId = (c: LiveIconClass): string => `ed-live-icon-${c}`;

/** Total over every input: non-strings and unknown strings are `generic`. */
export function vehicleIconClass(vehicleType: unknown): LiveIconClass {
  if (typeof vehicleType !== 'string') return 'generic';
  const t = vehicleType.toLowerCase();
  for (const c of ['car', 'motorcycle', 'truck', 'bus'] as const) {
    if (LIVE_ICON_TYPES[c].includes(t)) return c;
  }
  return 'generic';
}

type Poly = ReadonlyArray<readonly [number, number]>;
/** Shapes in a 32 x 32 box, x to the right, y down, nose at the top (north). */
const SHAPES: Readonly<Record<LiveIconClass, readonly Poly[]>> = {
  car: [
    [
      [16, 2],
      [23, 7],
      [23, 29],
      [9, 29],
      [9, 7],
    ],
  ],
  motorcycle: [
    [
      [16, 3],
      [19, 9],
      [18, 29],
      [14, 29],
      [13, 9],
    ],
    [
      [10, 10],
      [22, 10],
      [22, 13],
      [10, 13],
    ],
  ],
  truck: [
    [
      [11, 2],
      [21, 2],
      [22, 10],
      [10, 10],
    ],
    [
      [10, 11],
      [22, 11],
      [22, 30],
      [10, 30],
    ],
  ],
  bus: [
    [
      [12, 1],
      [20, 1],
      [21, 3],
      [21, 31],
      [11, 31],
      [11, 3],
    ],
  ],
  generic: [
    [
      [16, 2],
      [26, 28],
      [16, 22],
      [6, 28],
    ],
  ],
};

export const ICON_SIZE = 48;
export const ICON_PIXEL_RATIO = 2;
const BUFFER = 8;
const CUTOFF = 0.25;

function inside(poly: Poly, x: number, y: number): boolean {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi = 0, yi = 0] = poly[i] ?? [];
    const [xj = 0, yj = 0] = poly[j] ?? [];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}

export interface SdfImage {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray;
}

/** Rasterizes one class and encodes the distance field MapLibre expects (edge at alpha ~191). */
export function buildIconSdf(c: LiveIconClass): SdfImage {
  const n = ICON_SIZE;
  const off = (n - 32) / 2;
  const mask = new Uint8Array(n * n);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      mask[y * n + x] = SHAPES[c].some((p) => inside(p, x + 0.5 - off, y + 0.5 - off)) ? 1 : 0;
    }
  }
  const data = new Uint8ClampedArray(n * n * 4);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const here = mask[y * n + x] ?? 0;
      let best = BUFFER;
      for (let dy = -BUFFER; dy <= BUFFER; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= n) continue;
        for (let dx = -BUFFER; dx <= BUFFER; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= n || (mask[yy * n + xx] ?? 0) === here) continue;
          best = Math.min(best, Math.hypot(dx, dy));
        }
      }
      const signed = here === 1 ? -best : best;
      const alpha = 255 - 255 * (signed / BUFFER + CUTOFF);
      const i = (y * n + x) * 4;
      data[i] = 255;
      data[i + 1] = 255;
      data[i + 2] = 255;
      data[i + 3] = Math.max(0, Math.min(255, Math.round(alpha)));
    }
  }
  return { width: n, height: n, data };
}

/** Registers the five SDF icons that are missing. Safe to call again after a style change. */
export function registerLiveIcons(map: MapPort): void {
  for (const c of LIVE_ICON_CLASSES) {
    const id = liveIconId(c);
    if (map.hasImage(id)) continue;
    map.addImage(id, buildIconSdf(c), { sdf: true, pixelRatio: ICON_PIXEL_RATIO });
  }
}
