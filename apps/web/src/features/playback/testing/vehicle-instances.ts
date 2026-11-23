// Test helpers over the vehicle layer's instance meshes. A model variant has one mesh per material
// primitive and all of them share one instance matrix attribute, so a count must be taken once per
// attribute, not once per mesh.
import type { InstancedMesh } from 'three';
import type { GroupKey } from '@simtj/playback';

interface MeshSource {
  meshes(): ReadonlyMap<GroupKey, readonly InstancedMesh[]>;
}

/** The distinct (matrix attribute, count) pairs of a group key, one per drawn variant. */
function draws(
  layer: MeshSource,
  key: GroupKey,
): Array<{ array: ArrayLike<number>; count: number }> {
  const seen = new Set<object>();
  const out: Array<{ array: ArrayLike<number>; count: number }> = [];
  for (const mesh of layer.meshes().get(key) ?? []) {
    if (seen.has(mesh.instanceMatrix)) continue;
    seen.add(mesh.instanceMatrix);
    out.push({ array: mesh.instanceMatrix.array, count: mesh.count });
  }
  return out;
}

/** Instances drawn for a group key, summed over its variants. */
export function drawnCount(layer: MeshSource, key: GroupKey): number {
  return draws(layer, key).reduce((a, d) => a + d.count, 0);
}

/** Every drawn instance matrix (16 numbers each, column-major) of a group key. */
export function drawnMatrices(layer: MeshSource, key: GroupKey): number[][] {
  const out: number[][] = [];
  for (const d of draws(layer, key)) {
    for (let k = 0; k < d.count; k += 1) {
      out.push(Array.from({ length: 16 }, (_, i) => d.array[k * 16 + i] as number));
    }
  }
  return out;
}

/** Instances drawn over all group keys. */
export function drawnTotal(layer: MeshSource): number {
  let total = 0;
  for (const key of layer.meshes().keys()) total += drawnCount(layer, key);
  return total;
}
