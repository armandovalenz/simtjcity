// Vehicle model factory (Requirements 24.3 to 24.5, 24.9, 24.12): baking an in-memory scene puts the
// nose on +y, the base on z = 0 and the length on the SUMO length, marks only paint as paint, and a
// failed load is counted, never thrown.
import { BoxGeometry, Group, Mesh, MeshStandardMaterial, Box3 } from 'three';
import { describe, expect, it } from 'vitest';
import { VEHICLE_MODELS, modelLengthMeters, type VehicleModelData } from '@simtj/playback';
import { loadVehicleModelLibrary, prepareVehicle } from './vehicle-model-library';

/** A toy car along glTF +Z: body 2 x 1.2 x 4.6, a "headlight" box at the +Z end. */
function toyScene(forwardSign: 1 | -1, alongX = false): Group {
  const group = new Group();
  const body = new Mesh(
    new BoxGeometry(alongX ? 4.6 : 2, 1.2, alongX ? 2 : 4.6).translate(0, 0.6, 0),
    new MeshStandardMaterial({ name: 'body paint', color: 0x336699 }),
  );
  const light = new Mesh(
    new BoxGeometry(0.4, 0.2, 0.1).translate(
      alongX ? forwardSign * 2.3 : 0,
      0.8,
      alongX ? 0 : forwardSign * 2.3,
    ),
    new MeshStandardMaterial({ name: 'headlights', color: 0xffffee }),
  );
  group.add(body, light);
  return group;
}

const toyModel = (forward: VehicleModelData['forward']): VehicleModelData => ({
  id: 'toy',
  file: 'toy.glb',
  vehicleClass: 'passenger',
  forward,
  width: 2,
  height: 1.2,
  length: 4.6,
  paintMaterials: ['body paint'],
  paintKey: null,
  paintNode: null,
});

describe('prepareVehicle', () => {
  it.each([
    ['+z', toyScene(1)],
    ['-z', toyScene(-1)],
    ['+x', toyScene(1, true)],
    ['-x', toyScene(-1, true)],
  ] as const)(
    'puts the nose of a %s model on +y at the SUMO length, base on z = 0',
    (forward, scene) => {
      const length = modelLengthMeters('passenger');
      const p = prepareVehicle(scene, toyModel(forward), length);
      const box = new Box3();
      for (const part of p.parts) {
        part.geometry.computeBoundingBox();
        if (part.geometry.boundingBox !== null) box.union(part.geometry.boundingBox);
      }
      expect(box.max.y - box.min.y).toBeCloseTo(length, 6);
      expect(box.min.z).toBeCloseTo(0, 6);
      expect((box.max.x + box.min.x) / 2).toBeCloseTo(0, 6);
      // One flat geometry per model; the headlight vertices carry its colour and sit at the nose.
      expect(p.parts).toHaveLength(1);
      const geometry = (p.parts[0] as (typeof p.parts)[number]).geometry;
      const colour = geometry.getAttribute('color');
      const position = geometry.getAttribute('position');
      let lightY = Number.NEGATIVE_INFINITY;
      for (let i = 0; i < colour.count; i += 1) {
        if (colour.getX(i) > 0.9 && colour.getZ(i) > 0.8)
          lightY = Math.max(lightY, position.getY(i));
      }
      expect(lightY).toBeGreaterThan(length / 2 - 0.5);
      expect(p.size.length).toBeCloseTo(length, 6);
      expect(p.size.width).toBeGreaterThan(1.7);
      expect(p.size.width).toBeLessThan(2.1);
    },
  );

  it('merges a flat model into one geometry whose paint mask marks only the paint (24.4, 24.5)', () => {
    const p = prepareVehicle(toyScene(1), toyModel('+z'), 5);
    expect(p.parts).toHaveLength(1);
    const part = p.parts[0] as (typeof p.parts)[number];
    expect(part.paint).toBe(true);
    expect(part.material.vertexColors).toBe(true);
    const mask = part.geometry.getAttribute('aPaint');
    const colour = part.geometry.getAttribute('color');
    let painted = 0;
    let lights = 0;
    for (let i = 0; i < mask.count; i += 1) {
      if (mask.getX(i) === 1) painted += 1;
      else if (colour.getX(i) > 0.9) lights += 1;
    }
    // A box is 24 vertices: the body is paint, the headlight keeps its authored colour.
    expect(painted).toBe(24);
    expect(lights).toBe(24);
  });
});

describe('loadVehicleModelLibrary', () => {
  it('counts every model as failed when loading rejects, and never throws', async () => {
    const lib = await loadVehicleModelLibrary({
      loadScene: () => Promise.reject(new Error('forced')),
      urlOf: () => 'blob:none',
    });
    expect(lib.loadedCount).toBe(0);
    expect(lib.failedCount).toBe(VEHICLE_MODELS.length);
    expect(lib.variants('passenger')).toEqual([]);
    lib.dispose();
  });

  it('loads a shared file once and builds one variant per model of the class', async () => {
    const calls: string[] = [];
    const lib = await loadVehicleModelLibrary({
      urlOf: (file) => file,
      loadScene: (url) => {
        calls.push(url);
        return Promise.resolve({ scene: toyScene(1), animations: [] });
      },
    });
    expect(new Set(calls).size).toBe(calls.length);
    expect(calls).toHaveLength(new Set(VEHICLE_MODELS.map((m) => m.file)).size);
    expect(lib.failedCount).toBe(0);
    for (const key of ['passenger', 'taxi', 'bus', 'coach', 'trailer', 'bicycle'] as const) {
      expect(lib.variants(key).length).toBe(
        VEHICLE_MODELS.filter((m) => m.vehicleClass === key).length,
      );
    }
    expect(lib.variants('__generic')).toEqual([]);
    lib.dispose();
  });
});

describe('loadVehicleModelLibrary byte progress (26.2)', () => {
  it('reports the manifest total up front, grows with the bytes read, and never exceeds the total', async () => {
    const files = [...new Set(VEHICLE_MODELS.map((m) => m.file))];
    const sizes = new Map(files.map((f, i) => [f, 1000 * (i + 1)]));
    const total = [...sizes.values()].reduce((a, b) => a + b, 0);
    const seen: Array<{ loadedBytes: number; totalBytes: number | null }> = [];
    await loadVehicleModelLibrary({
      urlOf: (file) => file,
      bytesOf: (file) => sizes.get(file) ?? null,
      onProgress: (b) => seen.push({ ...b }),
      loadScene: (url, onProgress) => {
        onProgress?.((sizes.get(url) as number) / 2);
        onProgress?.((sizes.get(url) as number) * 10); // over-reporting is clamped
        return Promise.resolve({ scene: toyScene(1), animations: [] });
      },
    });
    expect(seen.at(-1)).toEqual({ loadedBytes: total, totalBytes: total });
    expect(seen.every((b) => b.totalBytes === null || b.loadedBytes <= b.totalBytes)).toBe(true);
    const loaded = seen.map((b) => b.loadedBytes);
    expect(loaded).toEqual([...loaded].sort((a, b) => a - b));
    // Every file is registered before the first byte, so a total is only ever the complete one.
    expect(seen.filter((b) => b.loadedBytes > 0).every((b) => b.totalBytes === total)).toBe(true);
  });

  it('has an unknown total when a file has no known size', async () => {
    const seen: Array<number | null> = [];
    await loadVehicleModelLibrary({
      urlOf: (file) => file,
      bytesOf: () => null,
      onProgress: (b) => seen.push(b.totalBytes),
      loadScene: () => Promise.resolve({ scene: toyScene(1), animations: [] }),
    });
    expect(seen.every((t) => t === null)).toBe(true);
  });
});
