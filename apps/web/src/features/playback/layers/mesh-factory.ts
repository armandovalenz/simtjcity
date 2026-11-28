// Mesh factory (Requirements 2.4, 2.8 to 2.10). One merged geometry per vehicle mesh spec, so one
// group is one draw call, and one InstancedMesh per group key present in the run. Meshes are in
// metres, origin is the front bumper, nose along +y, base at z = 0; the layer scales each instance per latitude.
import {
  BoxGeometry,
  BufferGeometry,
  DynamicDrawUsage,
  InstancedMesh,
  MeshLambertMaterial,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { VEHICLE_MESH_SPECS, type GroupKey, type VehicleMeshSpec } from '@simtj/playback';

const CAPACITY_STEP = 64;

export function roundCapacity(n: number): number {
  return Math.max(CAPACITY_STEP, Math.ceil(Math.max(1, n) / CAPACITY_STEP) * CAPACITY_STEP);
}

export function createVehicleGeometry(spec: VehicleMeshSpec): BufferGeometry {
  const parts = spec.parts.map((part) =>
    new BoxGeometry(part.width, part.length, part.height).translate(
      0,
      part.offsetForward,
      part.offsetUp + part.height / 2,
    ),
  );
  const merged = mergeGeometries(parts, false);
  for (const part of parts) part.dispose();
  return merged;
}

export function createGroupMesh(key: GroupKey, capacity: number): InstancedMesh {
  const spec = VEHICLE_MESH_SPECS[key];
  const mesh = new InstancedMesh(
    createVehicleGeometry(spec),
    new MeshLambertMaterial({ color: spec.color }),
    roundCapacity(capacity),
  );
  mesh.instanceMatrix.setUsage(DynamicDrawUsage);
  mesh.frustumCulled = false;
  mesh.count = 0;
  mesh.name = `simtj-pb-${key}`;
  return mesh;
}

export function disposeGroupMesh(mesh: InstancedMesh): void {
  mesh.geometry.dispose();
  (mesh.material as MeshLambertMaterial).dispose();
  mesh.dispose();
}
