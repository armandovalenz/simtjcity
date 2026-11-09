import fc from 'fast-check';
import { describe, it } from 'vitest';
import { isAxisAlignedBox } from './box.js';
import { boxCandidateArbitrary } from './testing/index.js';

/** Direct transcription of the glossary definition, written independently of box.ts. */
function referenceIsAxisAlignedBox(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as { type?: unknown; coordinates?: unknown };
  if (v.type !== 'Polygon' || !Array.isArray(v.coordinates)) return false;
  if (v.coordinates.length !== 1) return false; // one ring, no holes
  const ring: unknown = v.coordinates[0];
  if (!Array.isArray(ring) || ring.length !== 5) return false;
  const pts: [number, number][] = [];
  for (const p of ring as unknown[]) {
    if (!Array.isArray(p) || p.length !== 2) return false;
    const [x, y] = p as unknown[];
    if (typeof x !== 'number' || typeof y !== 'number') return false;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
    pts.push([x, y]);
  }
  const eq = (a: [number, number], b: [number, number]): boolean => a[0] === b[0] && a[1] === b[1];
  if (!eq(pts[0] as [number, number], pts[4] as [number, number])) return false;
  const keys = new Set(pts.slice(0, 4).map((p) => `${String(p[0])},${String(p[1])}`));
  if (keys.size !== 4) return false;
  for (let i = 0; i < 4; i += 1) {
    const a = pts[i] as [number, number];
    const b = pts[i + 1] as [number, number];
    const dx = a[0] !== b[0];
    const dy = a[1] !== b[1];
    if (dx === dy) return false;
  }
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  return Math.max(...xs) - Math.min(...xs) > 0 && Math.max(...ys) - Math.min(...ys) > 0;
}

describe('isAxisAlignedBox', () => {
  it('Property 1: The Axis_Aligned_Box check matches its definition. Validates: Requirements 1.11, 1.8', () => {
    fc.assert(
      fc.property(boxCandidateArbitrary, (value) => {
        return isAxisAlignedBox(value) === referenceIsAxisAlignedBox(value);
      }),
    );
  });
});
