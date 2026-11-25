// Instanced skinned figures (Requirement 25, ADR-014): the method chosen for hundreds of animated
// people and dogs. Each model's walk clips are baked once, on the CPU, into a bone-matrix texture
// (one row per frame, four texels per bone). The vertex shader then skins every instance from that
// texture at its own cycle phase, so one InstancedMesh per material primitive draws any number of
// walkers of one variant, each at its own point of the walk, with no per-instance skeleton and no
// per-frame CPU animation. The baked matrix already carries the scene frame (metres, nose along +y,
// feet at z = 0), so instances use the same position, heading and scale matrix as the vehicles.
import {
  AnimationMixer,
  Bone,
  BufferGeometry,
  DataTexture,
  FloatType,
  Matrix4,
  MeshLambertMaterial,
  NearestFilter,
  RGBAFormat,
  Vector3,
  type Object3D,
  type SkinnedMesh,
  type Texture,
} from 'three';
import { forwardBasis, type ModelForward } from '@simtj/playback';
import type { LoadedScene } from './gltf-scene';
import type { StandardLike } from './paint-material';

export interface BakedClip {
  /** First row of the clip in the bone texture. */
  startRow: number;
  rows: number;
  durationSeconds: number;
}

export interface SkinnedPart {
  /** Slot name of the primitive (`skin`, `top`, ...), from the catalogue. */
  slot: string;
  geometry: BufferGeometry;
  material: MeshLambertMaterial;
}

export interface SkinnedAsset {
  id: string;
  parts: readonly SkinnedPart[];
  boneTexture: DataTexture;
  clips: ReadonlyMap<string, BakedClip>;
  /** Tracked bone positions per row, `[x, y, z]` in the scene frame at scale 1. */
  tracked: ReadonlyMap<string, Float32Array>;
  /** Bytes of the bone texture on the GPU. */
  boneTextureBytes: number;
  dispose(): void;
}

export interface BakeSpec {
  id: string;
  /** Slot names the model has (its material names). */
  slots: readonly string[];
  /** Clip name in the GLB to the number of baked frames. */
  clips: Readonly<Record<string, number>>;
  forward: ModelForward;
  /** Uniform scale from model units to metres. */
  scale: number;
  /** `bounds`: centre x/y of the bind pose on the origin and its lowest point on z = 0. */
  anchor: 'root' | 'bounds';
  /** Names of bones whose positions are baked next to the matrices. */
  tracked: readonly string[];
  /** Makes the material of a slot, given the source glTF material. */
  makeMaterial: (slot: string, source: StandardLike) => MeshLambertMaterial;
}

const sanitize = (name: string): string => name.replace(/[^A-Za-z0-9_]/g, '');

function basisMatrix(forward: ModelForward): Matrix4 {
  const b = forwardBasis(forward);
  return new Matrix4().set(
    b[0] as number,
    b[1] as number,
    b[2] as number,
    0,
    b[3] as number,
    b[4] as number,
    b[5] as number,
    0,
    b[6] as number,
    b[7] as number,
    b[8] as number,
    0,
    0,
    0,
    0,
    1,
  );
}

/**
 * Shifts every baked matrix so the skinned pose of row 0 is centred on x and y with its lowest point
 * on z = 0. Measured on the baked pose, not the bind pose, because a clip may move the root (the dog's
 * walk does). A pure translation T changes only the translation column of an affine matrix.
 */
function anchorOnFirstFrame(
  mesh: SkinnedMesh,
  data: Float32Array,
  width: number,
  rows: number,
  tracked: Map<string, Float32Array>,
): void {
  const pos = mesh.geometry.getAttribute('position');
  const index = mesh.geometry.getAttribute('skinIndex');
  const weight = mesh.geometry.getAttribute('skinWeight');
  const v = new Vector3();
  const acc = new Vector3();
  const tmp = new Vector3();
  const m = new Matrix4();
  const lo = new Vector3(Infinity, Infinity, Infinity);
  const hi = new Vector3(-Infinity, -Infinity, -Infinity);
  for (let i = 0; i < pos.count; i += 1) {
    v.fromBufferAttribute(pos, i);
    acc.set(0, 0, 0);
    for (let k = 0; k < 4; k += 1) {
      const w = weight.getComponent(i, k);
      if (w <= 0) continue;
      m.fromArray(data, Math.round(index.getComponent(i, k)) * 16);
      acc.add(tmp.copy(v).applyMatrix4(m).multiplyScalar(w));
    }
    lo.min(acc);
    hi.max(acc);
  }
  const tx = -(lo.x + hi.x) / 2;
  const ty = -(lo.y + hi.y) / 2;
  const tz = -lo.z;
  for (let o = 0; o < width * rows * 4; o += 16) {
    data[o + 12] = (data[o + 12] as number) + tx;
    data[o + 13] = (data[o + 13] as number) + ty;
    data[o + 14] = (data[o + 14] as number) + tz;
  }
  for (const positions of tracked.values()) {
    for (let o = 0; o < positions.length; o += 3) {
      positions[o] = (positions[o] as number) + tx;
      positions[o + 1] = (positions[o + 1] as number) + ty;
      positions[o + 2] = (positions[o + 2] as number) + tz;
    }
  }
}

/** Bakes a loaded skinned scene into a `SkinnedAsset`. Exported for the unit tests. */
export function bakeSkinnedAsset(loaded: LoadedScene, spec: BakeSpec): SkinnedAsset {
  const { scene } = loaded;
  scene.updateMatrixWorld(true);
  const meshes: SkinnedMesh[] = [];
  scene.traverse((o) => {
    if ((o as Partial<SkinnedMesh>).isSkinnedMesh === true) meshes.push(o as SkinnedMesh);
  });
  const first = meshes[0];
  if (first === undefined) throw new Error('no skinned mesh');
  const skeleton = first.skeleton;
  const bones: Bone[] = skeleton.bones;

  const basis = basisMatrix(spec.forward);
  const anchor = new Matrix4();
  // A: skinned model space to the scene frame at scale 1 metre per unit of `spec.scale`.
  const a = new Matrix4().multiplyMatrices(
    anchor,
    new Matrix4().makeScale(spec.scale, spec.scale, spec.scale).multiply(basis),
  );

  const clipRows = Object.entries(spec.clips);
  const totalRows = clipRows.reduce((sum, [, frames]) => sum + frames, 0);
  const boneCount = bones.length;
  const width = boneCount * 4;
  const data = new Float32Array(width * totalRows * 4);
  const trackedNames = spec.tracked.map(sanitize);
  const trackedBones = trackedNames.map((n) => bones.find((b) => sanitize(b.name) === n));
  const tracked = new Map<string, Float32Array>();
  spec.tracked.forEach((name, i) => {
    if (trackedBones[i] !== undefined) tracked.set(name, new Float32Array(totalRows * 3));
  });

  const mixer = new AnimationMixer(scene);
  const clips = new Map<string, BakedClip>();
  const offset = new Matrix4();
  const world = new Matrix4();
  const bindInverse = first.bindMatrixInverse;
  const preBone = new Matrix4().multiplyMatrices(
    a,
    new Matrix4().multiplyMatrices(first.matrixWorld, bindInverse),
  );
  const p = new Vector3();
  let row = 0;
  for (const [name, frames] of clipRows) {
    const clip = loaded.animations.find((c) => c.name === name);
    if (clip === undefined) throw new Error(`missing clip ${name}`);
    mixer.stopAllAction();
    const action = mixer.clipAction(clip);
    action.play();
    clips.set(name, { startRow: row, rows: frames, durationSeconds: clip.duration });
    for (let f = 0; f < frames; f += 1) {
      // A loop of N frames covers [0, duration): frame N would repeat frame 0.
      mixer.setTime((f * clip.duration) / frames);
      scene.updateMatrixWorld(true);
      for (let i = 0; i < boneCount; i += 1) {
        const bone = bones[i] as Bone;
        offset.multiplyMatrices(bone.matrixWorld, skeleton.boneInverses[i] as Matrix4);
        // scene = A * meshWorld * bindInverse * (boneWorld * boneInverse) * bindMatrix
        world.multiplyMatrices(preBone, offset).multiply(first.bindMatrix);
        world.toArray(data, (row * width + i * 4) * 4);
      }
      trackedBones.forEach((bone, i) => {
        if (bone === undefined) return;
        p.setFromMatrixPosition(bone.matrixWorld).applyMatrix4(a);
        (tracked.get(spec.tracked[i] as string) as Float32Array).set([p.x, p.y, p.z], row * 3);
      });
      row += 1;
    }
  }
  mixer.stopAllAction();
  mixer.uncacheRoot(scene);
  if (spec.anchor === 'bounds') anchorOnFirstFrame(first, data, width, totalRows, tracked);

  const boneTexture = new DataTexture(data, width, totalRows, RGBAFormat, FloatType);
  boneTexture.minFilter = NearestFilter;
  boneTexture.magFilter = NearestFilter;
  boneTexture.generateMipmaps = false;
  boneTexture.needsUpdate = true;

  const parts: SkinnedPart[] = meshes.map((mesh, index) => {
    const source = (
      Array.isArray(mesh.material) ? mesh.material[0] : mesh.material
    ) as StandardLike;
    // The slot is the material name (skin, eyes, brows, hair, top, bottom, shoes, hat): one material
    // can cover two primitives (a one-piece outfit), so primitive order is not the slot list.
    const slot = spec.slots.includes(source.name)
      ? source.name
      : (spec.slots[index] ?? source.name);
    return { slot, geometry: mesh.geometry, material: spec.makeMaterial(slot, source) };
  });
  return {
    id: spec.id,
    parts,
    boneTexture,
    clips,
    tracked,
    boneTextureBytes: data.byteLength,
    dispose() {
      boneTexture.dispose();
      const textures = new Set<Texture>();
      for (const part of parts) {
        part.geometry.dispose();
        if (part.material.map !== null) textures.add(part.material.map);
        part.material.dispose();
      }
      for (const t of textures) t.dispose();
    },
  };
}

/** Releases what a loaded scene still holds after baking: the skeleton and the unused source materials. */
export function releaseSourceScene(root: Object3D): void {
  root.traverse((o) => {
    const mesh = o as Partial<SkinnedMesh>;
    if (mesh.isSkinnedMesh === true) mesh.skeleton?.dispose();
    const material = (o as { material?: unknown }).material;
    for (const m of Array.isArray(material) ? material : [material]) {
      (m as { dispose?: () => void } | undefined)?.dispose?.();
    }
  });
}
