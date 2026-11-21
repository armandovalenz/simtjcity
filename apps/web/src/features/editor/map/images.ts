// Overlay images (Requirements 2.6, 6.3, 7.4): arrow, double arrow, signal, bus stop, diamond, the
// ▶/◀ glyphs and a 16 x 16 hatch, drawn on a canvas at run time. Each add is guarded by `hasImage`
// and the whole set is re-registered on every `style.load`, because a style change drops images.
// The glyphs are drawn in their final dark color rather than as SDF masks (see README, deviations).
import { IMAGE } from './layer-ids';
import type { MapPort } from './map-port';

export interface ImageSpec {
  readonly id: string;
  readonly size: number;
  readonly pixelRatio: number;
  readonly draw: (ctx: CanvasRenderingContext2D, size: number) => void;
}

const INK = '#111827';
const ACCENT = '#7a2e0e';

function poly(
  ctx: CanvasRenderingContext2D,
  points: ReadonlyArray<readonly [number, number]>,
): void {
  ctx.beginPath();
  points.forEach(([x, y], i) => {
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.closePath();
  ctx.fill();
}

export const IMAGE_SPECS: readonly ImageSpec[] = [
  {
    id: IMAGE.arrow,
    size: 32,
    pixelRatio: 2,
    draw: (ctx, s) => {
      ctx.fillStyle = ACCENT;
      poly(ctx, [
        [s * 0.2, s * 0.25],
        [s * 0.85, s * 0.5],
        [s * 0.2, s * 0.75],
      ]);
    },
  },
  {
    id: IMAGE.arrowDouble,
    size: 32,
    pixelRatio: 2,
    draw: (ctx, s) => {
      ctx.fillStyle = ACCENT;
      poly(ctx, [
        [s * 0.1, s * 0.25],
        [s * 0.5, s * 0.5],
        [s * 0.1, s * 0.75],
      ]);
      poly(ctx, [
        [s * 0.9, s * 0.25],
        [s * 0.5, s * 0.5],
        [s * 0.9, s * 0.75],
      ]);
    },
  },
  {
    id: IMAGE.signal,
    size: 32,
    pixelRatio: 2,
    draw: (ctx, s) => {
      ctx.fillStyle = INK;
      ctx.fillRect(s * 0.35, s * 0.1, s * 0.3, s * 0.8);
      ctx.fillStyle = '#ffffff';
      for (const y of [0.25, 0.5, 0.75]) {
        ctx.beginPath();
        ctx.arc(s * 0.5, s * y, s * 0.07, 0, Math.PI * 2);
        ctx.fill();
      }
    },
  },
  {
    id: IMAGE.busStop,
    size: 32,
    pixelRatio: 2,
    draw: (ctx, s) => {
      ctx.fillStyle = '#0f6b3a';
      ctx.fillRect(s * 0.15, s * 0.15, s * 0.7, s * 0.7);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(s * 0.3, s * 0.3, s * 0.4, s * 0.25);
    },
  },
  {
    id: IMAGE.diamond,
    size: 32,
    pixelRatio: 2,
    draw: (ctx, s) => {
      ctx.fillStyle = INK;
      poly(ctx, [
        [s * 0.5, s * 0.1],
        [s * 0.9, s * 0.5],
        [s * 0.5, s * 0.9],
        [s * 0.1, s * 0.5],
      ]);
    },
  },
  {
    id: IMAGE.forward,
    size: 32,
    pixelRatio: 2,
    draw: (ctx, s) => {
      ctx.fillStyle = INK;
      poly(ctx, [
        [s * 0.25, s * 0.2],
        [s * 0.8, s * 0.5],
        [s * 0.25, s * 0.8],
      ]);
    },
  },
  {
    id: IMAGE.back,
    size: 32,
    pixelRatio: 2,
    draw: (ctx, s) => {
      ctx.fillStyle = INK;
      poly(ctx, [
        [s * 0.75, s * 0.2],
        [s * 0.2, s * 0.5],
        [s * 0.75, s * 0.8],
      ]);
    },
  },
  {
    id: IMAGE.both,
    size: 32,
    pixelRatio: 2,
    draw: (ctx, s) => {
      ctx.fillStyle = INK;
      // Two triangles pointing away from each other: cars enter and leave here.
      poly(ctx, [
        [s * 0.5, s * 0.2],
        [s * 0.9, s * 0.5],
        [s * 0.5, s * 0.8],
      ]);
      poly(ctx, [
        [s * 0.5, s * 0.2],
        [s * 0.1, s * 0.5],
        [s * 0.5, s * 0.8],
      ]);
    },
  },
  {
    id: IMAGE.hatch,
    size: 16,
    pixelRatio: 1,
    draw: (ctx, s) => {
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1;
      for (let i = -s; i < s * 2; i += 6) {
        ctx.beginPath();
        ctx.moveTo(i, s);
        ctx.lineTo(i + s, 0);
        ctx.stroke();
      }
    },
  },
];

export type ImageFactory = (spec: ImageSpec) => ImageData | null;

/** Draws on `OffscreenCanvas` when present, else on a detached canvas element. */
export const canvasImageFactory: ImageFactory = (spec) => {
  const canvas: OffscreenCanvas | HTMLCanvasElement =
    typeof OffscreenCanvas === 'function'
      ? new OffscreenCanvas(spec.size, spec.size)
      : Object.assign(document.createElement('canvas'), { width: spec.size, height: spec.size });
  const ctx = canvas.getContext('2d') as CanvasRenderingContext2D | null;
  if (ctx === null) return null;
  spec.draw(ctx, spec.size);
  return ctx.getImageData(0, 0, spec.size, spec.size);
};

/** Adds every image that is not already there. Safe to call again after a style change. */
export function registerImages(map: MapPort, factory: ImageFactory = canvasImageFactory): void {
  for (const spec of IMAGE_SPECS) {
    if (map.hasImage(spec.id)) continue;
    const data = factory(spec);
    if (data === null) continue;
    map.addImage(spec.id, data, { pixelRatio: spec.pixelRatio });
  }
}
