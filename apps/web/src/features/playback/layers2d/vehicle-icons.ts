// Vehicle icons for Replay 2D (Requirements 17.3, 17.4, 17.9). Four top-down, north-up silhouettes
// built in code as signed distance fields in the alpha channel, so `icon-color` tints them and
// `icon-rotate` turns them by heading. No sprite sheet, no external file, no `fetch`, no `Image`
// (`maplibre-sprites-icons`). `iconMask` is pure, so the "every silhouette differs" check (17.4)
// needs no canvas.
import { ICON_CLASSES, type IconClass } from '@simtj/playback';
import { ICON_IMAGE_PREFIX } from './layer-ids-2d';

/** Distance-field buffer around the silhouette, in pixels. */
export const SDF_BUFFER = 8;
const SDF_CUTOFF = 0.25;
/** Inner square of a registered icon, in pixels (the image is `+ 2 * SDF_BUFFER`). */
export const ICON_SIZE = 32;
export const ICON_PIXEL_RATIO = 2;

export interface IconMask {
  width: number;
  height: number;
  /** RGBA, the distance field in alpha. */
  data: Uint8ClampedArray;
}

type Inside = (x: number, y: number) => boolean;

const rect = (x0: number, y0: number, x1: number, y1: number): Inside => {
  return (x, y) => x >= x0 && x <= x1 && y >= y0 && y <= y1;
};
const rounded = (x0: number, y0: number, x1: number, y1: number, r: number): Inside => {
  return (x, y) => {
    if (x < x0 || x > x1 || y < y0 || y > y1) return false;
    const cx = x < x0 + r ? x0 + r : x > x1 - r ? x1 - r : x;
    const cy = y < y0 + r ? y0 + r : y > y1 - r ? y1 - r : y;
    return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
  };
};
const triangleSign = (
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number => (px - bx) * (ay - by) - (ax - bx) * (py - by);
const triangle = (
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
): Inside => {
  return (x, y) => {
    const d1 = triangleSign(x, y, ax, ay, bx, by);
    const d2 = triangleSign(x, y, bx, by, cx, cy);
    const d3 = triangleSign(x, y, cx, cy, ax, ay);
    return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0));
  };
};

/** Silhouettes in unit coordinates: x across the width, y from the front (0) to the rear (1). */
const SHAPES: Readonly<Record<IconClass, Inside>> = {
  // A short rounded body.
  car: rounded(0.3, 0.2, 0.7, 0.8, 0.12),
  // A cab with a step to a wider, longer box.
  truck: (x, y) => rounded(0.32, 0.08, 0.68, 0.3, 0.06)(x, y) || rect(0.27, 0.34, 0.73, 0.96)(x, y),
  // The longest, narrow body with a window slot down the middle.
  bus: (x, y) => rounded(0.34, 0.02, 0.66, 0.98, 0.07)(x, y) && !rect(0.45, 0.14, 0.55, 0.86)(x, y),
  // An arrowhead for a vehicle of an unlisted type.
  generic: (x, y) => {
    return (
      triangle(0.5, 0.08, 0.74, 0.92, 0.26, 0.92)(x, y) &&
      !triangle(0.5, 0.62, 0.62, 0.92, 0.38, 0.92)(x, y)
    );
  },
};

/** Four samples per pixel (2 x 2) decide whether a pixel is inside. */
const SUBSAMPLES = [0.25, 0.75] as const;

/** Top-down north-up silhouette of `iconClass` as a distance field; `size` is the inner square. */
export function iconMask(iconClass: IconClass, size: number = ICON_SIZE): IconMask {
  const n = Math.max(4, Math.floor(size));
  const full = n + 2 * SDF_BUFFER;
  const inside = SHAPES[iconClass];
  const coverage = new Float32Array(full * full);
  for (let py = 0; py < full; py += 1) {
    for (let px = 0; px < full; px += 1) {
      let hits = 0;
      for (const sy of SUBSAMPLES) {
        for (const sx of SUBSAMPLES) {
          const u = (px + sx - SDF_BUFFER) / n;
          const v = (py + sy - SDF_BUFFER) / n;
          if (inside(u, v)) hits += 1;
        }
      }
      coverage[py * full + px] = hits / 4;
    }
  }
  const data = new Uint8ClampedArray(full * full * 4);
  const radius = SDF_BUFFER;
  for (let py = 0; py < full; py += 1) {
    for (let px = 0; px < full; px += 1) {
      const here = (coverage[py * full + px] as number) >= 0.5;
      // Distance to the nearest pixel on the other side of the edge, searched within the radius.
      let best = radius;
      for (let dy = -radius; dy <= radius; dy += 1) {
        const y = py + dy;
        if (y < 0 || y >= full) continue;
        for (let dx = -radius; dx <= radius; dx += 1) {
          const x = px + dx;
          if (x < 0 || x >= full) continue;
          const other = (coverage[y * full + x] as number) >= 0.5;
          if (other === here) continue;
          const d = Math.hypot(dx, dy);
          if (d < best) best = d;
        }
      }
      const signed = here ? -best : best;
      const alpha = 255 - 255 * (signed / radius + SDF_CUTOFF);
      const i = (py * full + px) * 4;
      data[i] = 255;
      data[i + 1] = 255;
      data[i + 2] = 255;
      data[i + 3] = Math.max(0, Math.min(255, Math.round(alpha)));
    }
  }
  return { width: full, height: full, data };
}

/** The structural subset of the map the icons use. */
export interface IconMap {
  hasImage(id: string): boolean;
  addImage(
    id: string,
    image: { width: number; height: number; data: Uint8Array | Uint8ClampedArray },
    options?: { sdf?: boolean; pixelRatio?: number },
  ): unknown;
  removeImage(id: string): unknown;
}

export const iconImageId = (iconClass: IconClass): string => `${ICON_IMAGE_PREFIX}${iconClass}`;

/**
 * Registers the four SDF icons that are missing and returns the IDs it added (17.3). Calling it
 * again adds only what the map dropped, for example after a style change (17.9).
 */
export function registerVehicleIcons(map: IconMap): string[] {
  const added: string[] = [];
  for (const iconClass of ICON_CLASSES) {
    const id = iconImageId(iconClass);
    if (map.hasImage(id)) continue;
    const mask = iconMask(iconClass);
    map.addImage(
      id,
      { width: mask.width, height: mask.height, data: mask.data },
      { sdf: true, pixelRatio: ICON_PIXEL_RATIO },
    );
    added.push(id);
  }
  return added;
}

/** Removes the icons `registerVehicleIcons` added, checking `hasImage` first. */
export function removeVehicleIcons(map: IconMap, ids: readonly string[]): void {
  for (const id of ids) if (map.hasImage(id)) map.removeImage(id);
}

/** Axis-aligned rectangles covering the inside of a mask, for an inline legend drawing (17.10). */
export function maskRects(mask: IconMask): { x: number; y: number; width: number }[] {
  const out: { x: number; y: number; width: number }[] = [];
  // The edge sits at alpha 255 * (1 - cutoff); at or above it a pixel is inside.
  const edge = 255 * (1 - SDF_CUTOFF);
  for (let y = 0; y < mask.height; y += 1) {
    let start = -1;
    for (let x = 0; x <= mask.width; x += 1) {
      const inside = x < mask.width && (mask.data[(y * mask.width + x) * 4 + 3] as number) >= edge;
      if (inside && start < 0) start = x;
      if (!inside && start >= 0) {
        out.push({ x: start, y, width: x - start });
        start = -1;
      }
    }
  }
  return out;
}
