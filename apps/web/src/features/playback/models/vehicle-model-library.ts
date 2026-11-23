// Vehicle model library (Requirements 24.1 to 24.5, 24.12). Loads the GLB of each model of the
// catalogue, then bakes the geometry into the scene frame of the Vehicle_Layer: metres, nose along
// +y, base at z = 0, centred on x and y, drawn at the SUMO length of its class with the width and
// height factors of `modelScale`. The layer then needs no per-model transform: one instance matrix
// of position, heading and latitude scale places any variant.
//
// Draw calls: the primitives of a variant are merged per base-colour texture. A flat-colour model
// (every material without a texture) becomes ONE geometry whose vertex colours carry the authored
// material colours and whose `aPaint` attribute marks the Body_Paint vertices, so one draw call
// draws the whole vehicle and the shader swaps only the paint for the instance colour. A textured
// atlas model (Kenney, Kay Lousberg) shares one texture across its primitives and also becomes one
// geometry, recoloured by the paint-key shader. A variant is then one InstancedMesh (24.4).
import {
  BufferAttribute,
  BufferGeometry,
  Matrix4,
  Mesh,
  MeshLambertMaterial,
  Box3,
  type Object3D,
  type Texture,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  VEHICLE_MODELS,
  forwardBasis,
  modelLengthMeters,
  modelScale,
  type GroupKey,
  type ModelVehicleClass,
  type VehicleModelData,
} from '@simtj/playback';
import { disposeScene, loadSceneWithGltfLoader, type LoadScene } from './gltf-scene';
import { createByteTracker, modelBytes, type ModelBytes } from './model-bytes';
import { vehicleModelUrl } from './model-urls';
import { installPaintMask, paintKeyOf, toLambert, type StandardLike } from './paint-material';

export interface PreparedPart {
  geometry: BufferGeometry;
  material: MeshLambertMaterial;
  /** Takes the per-instance body colour. */
  paint: boolean;
}

export interface PreparedVehicle {
  model: VehicleModelData;
  lengthMeters: number;
  /** Size after scaling, measured on the baked geometry: the layer and the tests read this. */
  size: { width: number; height: number; length: number };
  parts: readonly PreparedPart[];
}

function isPaintMesh(mesh: Mesh, material: StandardLike, model: VehicleModelData): boolean {
  if (model.paintMaterials.includes(material.name)) return true;
  if (model.paintKey === null || model.paintNode === null) return false;
  return mesh.name === model.paintNode || mesh.parent?.name === model.paintNode;
}

/**
 * Bakes a loaded scene into a `PreparedVehicle` at `lengthMeters`. Exported for unit tests, which
 * feed it an in-memory scene.
 */
export function prepareVehicle(
  scene: Object3D,
  model: VehicleModelData,
  lengthMeters: number,
): PreparedVehicle {
  scene.updateMatrixWorld(true);
  const b = forwardBasis(model.forward);
  const basis = new Matrix4().set(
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
  const meshes: Mesh[] = [];
  scene.traverse((o) => {
    const mesh = o as Partial<Mesh> & { isSkinnedMesh?: boolean };
    if (mesh.isMesh === true && mesh.isSkinnedMesh !== true) meshes.push(o as Mesh);
  });
  const baked = meshes.map((mesh) => {
    const geometry = mesh.geometry.clone();
    geometry.applyMatrix4(new Matrix4().multiplyMatrices(basis, mesh.matrixWorld));
    return geometry;
  });
  const bounds = new Box3();
  for (const g of baked) {
    g.computeBoundingBox();
    if (g.boundingBox !== null) bounds.union(g.boundingBox);
  }
  const native = {
    width: bounds.max.x - bounds.min.x,
    length: bounds.max.y - bounds.min.y,
    height: bounds.max.z - bounds.min.z,
  };
  const scale = modelScale({ ...model, ...native }, lengthMeters);
  const centreX = (bounds.min.x + bounds.max.x) / 2;
  const centreY = (bounds.min.y + bounds.max.y) / 2;
  interface Group {
    map: Texture | null;
    geometries: BufferGeometry[];
    sources: StandardLike[];
    paint: boolean;
  }
  const groups = new Map<string, Group>();
  baked.forEach((geometry, index) => {
    geometry.translate(-centreX, -centreY, -bounds.min.z);
    geometry.scale(scale.sx, scale.sy, scale.sz);
    const mesh = meshes[index] as Mesh;
    const source = (
      Array.isArray(mesh.material) ? mesh.material[0] : mesh.material
    ) as StandardLike;
    const paint = isPaintMesh(mesh, source, model);
    const map = source.map ?? null;
    const key = map === null ? 'flat' : map.uuid;
    const group = groups.get(key) ?? { map, geometries: [], sources: [], paint: false };
    group.geometries.push(normalizeForMerge(geometry, source, paint, map !== null));
    group.sources.push(source);
    group.paint ||= paint;
    groups.set(key, group);
  });
  const parts: PreparedPart[] = [...groups.values()].map((group) => {
    const geometry = mergeGeometries(group.geometries, false);
    for (const g of group.geometries) g.dispose();
    geometry.computeBoundingSphere();
    const first = group.sources[0] as StandardLike;
    if (group.map === null) {
      const material = new MeshLambertMaterial({ vertexColors: true });
      material.name = `${model.id}-flat`;
      if (group.paint) installPaintMask(material);
      return { geometry, material, paint: group.paint };
    }
    const key = group.paint && model.paintKey !== null ? paintKeyOf(model.paintKey) : null;
    const material = toLambert(first, { paint: key !== null, key });
    // The texture carries the colours; a factor other than white would tint every primitive alike.
    material.color.set(1, 1, 1);
    return { geometry, material, paint: key !== null };
  });
  return {
    model,
    lengthMeters,
    size: {
      width: native.width * scale.sx,
      height: native.height * scale.sz,
      length: native.length * scale.sy,
    },
    parts,
  };
}

/** A non-interleaved, non-normalized Float32 copy, so every merged attribute has the same layout. */
function plainFloat(
  attribute: { count: number; getComponent(index: number, component: number): number },
  itemSize: number,
): BufferAttribute {
  const out = new Float32Array(attribute.count * itemSize);
  for (let i = 0; i < attribute.count; i += 1) {
    for (let k = 0; k < itemSize; k += 1) out[i * itemSize + k] = attribute.getComponent(i, k);
  }
  return new BufferAttribute(out, itemSize);
}

/**
 * One geometry ready to merge: indexed, with exactly `position`, `normal`, and `uv` (textured) or
 * `color` + `aPaint` (flat). A flat primitive's authored material colour becomes its vertex colour.
 */
function normalizeForMerge(
  source: BufferGeometry,
  material: StandardLike,
  paint: boolean,
  textured: boolean,
): BufferGeometry {
  const g = new BufferGeometry();
  const position = source.getAttribute('position');
  g.setAttribute('position', plainFloat(position, 3));
  if (!source.hasAttribute('normal')) source.computeVertexNormals();
  g.setAttribute('normal', plainFloat(source.getAttribute('normal'), 3));
  const count = position.count;
  if (textured) {
    g.setAttribute(
      'uv',
      source.hasAttribute('uv')
        ? plainFloat(source.getAttribute('uv'), 2)
        : new BufferAttribute(new Float32Array(count * 2), 2),
    );
  } else {
    const colour = new Float32Array(count * 3);
    const c = material.color;
    for (let i = 0; i < count; i += 1) {
      colour[i * 3] = c?.r ?? 1;
      colour[i * 3 + 1] = c?.g ?? 1;
      colour[i * 3 + 2] = c?.b ?? 1;
    }
    g.setAttribute('color', new BufferAttribute(colour, 3));
    g.setAttribute('aPaint', new BufferAttribute(new Float32Array(count).fill(paint ? 1 : 0), 1));
  }
  const index = source.getIndex();
  g.setIndex(
    index === null
      ? Array.from({ length: count }, (_, i) => i)
      : new BufferAttribute(Uint32Array.from(index.array as ArrayLike<number>), 1),
  );
  source.dispose();
  return g;
}

export interface VehicleModelLibrary {
  /** Prepared variants of a class, in catalogue order; empty for the generic group or a failed class. */
  variants(key: GroupKey): readonly PreparedVehicle[];
  /** Models that loaded and models that failed. */
  readonly loadedCount: number;
  readonly failedCount: number;
  dispose(): void;
}

export interface LoadVehicleModelsOptions {
  models?: readonly VehicleModelData[];
  loadScene?: LoadScene;
  urlOf?: (file: string) => string | undefined;
  /** Bytes received and expected so far, for the Loading_Overlay (26.4). */
  onProgress?: (bytes: ModelBytes) => void;
  /** Size of a model file; defaults to the manifest. Tests inject their own. */
  bytesOf?: (file: string) => number | null;
}

/**
 * Loads every vehicle model. A model that fails to load or bake is skipped and counted; a class
 * without any model keeps its box (24.12). Never rejects.
 */
export async function loadVehicleModelLibrary(
  options: LoadVehicleModelsOptions = {},
): Promise<VehicleModelLibrary> {
  const models = options.models ?? VEHICLE_MODELS;
  const loadScene = options.loadScene ?? loadSceneWithGltfLoader;
  const urlOf = options.urlOf ?? vehicleModelUrl;
  const bytesOf = options.bytesOf ?? ((file: string) => modelBytes('vehicles', file));
  const bytes = createByteTracker((b) => options.onProgress?.(b));
  for (const file of new Set(models.map((m) => m.file))) bytes.start(file, bytesOf(file));
  // A file shared by two models (the city bus and the coach) is fetched once.
  const sceneByFile = new Map<string, Promise<Awaited<ReturnType<LoadScene>> | null>>();
  const sceneOf = (file: string): Promise<Awaited<ReturnType<LoadScene>> | null> => {
    const known = sceneByFile.get(file);
    if (known !== undefined) return known;
    const url = urlOf(file);
    const promise =
      url === undefined
        ? Promise.resolve(null)
        : loadScene(url, (loaded) => {
            bytes.update(file, loaded);
          }).then(
            (scene) => {
              bytes.finish(file);
              return scene;
            },
            () => null,
          );
    sceneByFile.set(file, promise);
    return promise;
  };
  const prepared = await Promise.all(
    models.map(async (model): Promise<PreparedVehicle | null> => {
      const loaded = await sceneOf(model.file);
      if (loaded === null) return null;
      try {
        return prepareVehicle(loaded.scene, model, modelLengthMeters(model.vehicleClass));
      } catch {
        return null;
      }
    }),
  );
  for (const promise of sceneByFile.values()) {
    const loaded = await promise;
    if (loaded !== null) disposeScene(loaded.scene, true);
  }
  const ok = prepared.filter((p): p is PreparedVehicle => p !== null);
  const byClass = new Map<ModelVehicleClass, PreparedVehicle[]>();
  for (const p of ok) {
    const list = byClass.get(p.model.vehicleClass) ?? [];
    list.push(p);
    byClass.set(p.model.vehicleClass, list);
  }
  let disposed = false;
  return {
    variants: (key) => (key === '__generic' ? [] : (byClass.get(key) ?? [])),
    loadedCount: ok.length,
    failedCount: models.length - ok.length,
    dispose() {
      if (disposed) return;
      disposed = true;
      const textures = new Set<{ dispose(): void }>();
      for (const p of ok) {
        for (const part of p.parts) {
          part.geometry.dispose();
          if (part.material.map !== null) textures.add(part.material.map);
          part.material.dispose();
        }
      }
      for (const t of textures) t.dispose();
      byClass.clear();
    },
  };
}
