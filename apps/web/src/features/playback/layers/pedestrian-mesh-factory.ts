// Pedestrian meshes (Requirements 18.1, 18.2). Three low-poly geometries, one InstancedMesh each, so
// the layer is three draw calls for any figure count: torso and head merged, and a left and a right
// leg pivoted at the hip. About 1.7 m tall, nose along +y, base at z = 0. A neutral grey-brown
// palette that no vehicle class uses (the vehicle colors are Okabe-Ito).
import {
  BoxGeometry,
  BufferGeometry,
  DynamicDrawUsage,
  InstancedMesh,
  MeshLambertMaterial,
  SphereGeometry,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const CAPACITY_STEP = 64;
export const BODY_COLOR = 0x8d7b68;
export const LEG_COLOR = 0x5c5248;
/** Height of the hip above the ground in metres; the legs hang from here. */
export const HIP_HEIGHT_M = 0.85;
/** Sideways offset of each leg from the body axis in metres. */
export const LEG_OFFSET_M = 0.1;

export const roundPedestrianCapacity = (n: number): number =>
  Math.max(CAPACITY_STEP, Math.ceil(Math.max(1, n) / CAPACITY_STEP) * CAPACITY_STEP);

function torsoAndHead(): BufferGeometry {
  const torso = new BoxGeometry(0.42, 0.24, 0.6).translate(0, 0, HIP_HEIGHT_M + 0.3);
  const head = new SphereGeometry(0.12, 8, 6).translate(0, 0, HIP_HEIGHT_M + 0.6 + 0.14);
  const merged = mergeGeometries([torso, head], false);
  torso.dispose();
  head.dispose();
  return merged;
}

/** A leg whose pivot (the hip) is at the local origin. */
function leg(): BufferGeometry {
  return new BoxGeometry(0.14, 0.16, HIP_HEIGHT_M).translate(0, 0, -HIP_HEIGHT_M / 2);
}

export interface PedestrianMeshes {
  body: InstancedMesh;
  legLeft: InstancedMesh;
  legRight: InstancedMesh;
}

export function createPedestrianMeshes(capacity: number): PedestrianMeshes {
  const size = roundPedestrianCapacity(capacity);
  const make = (geometry: BufferGeometry, color: number, name: string): InstancedMesh => {
    const material = new MeshLambertMaterial({ color, transparent: true, opacity: 1 });
    const mesh = new InstancedMesh(geometry, material, size);
    mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    mesh.frustumCulled = false;
    mesh.count = 0;
    mesh.name = name;
    return mesh;
  };
  return {
    body: make(torsoAndHead(), BODY_COLOR, 'simtj-pb-ped-body'),
    legLeft: make(leg(), LEG_COLOR, 'simtj-pb-ped-leg-left'),
    legRight: make(leg(), LEG_COLOR, 'simtj-pb-ped-leg-right'),
  };
}

export function disposePedestrianMeshes(m: PedestrianMeshes): void {
  for (const mesh of [m.body, m.legLeft, m.legRight]) {
    mesh.geometry.dispose();
    (mesh.material as MeshLambertMaterial).dispose();
    mesh.dispose();
  }
}
