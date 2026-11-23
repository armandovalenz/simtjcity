// People and dog library (Requirements 25.1 to 25.3, 25.12). Loads only the people models a run
// uses (`plan.people`) and the dog when some figure walks one, bakes their walk clips into bone
// textures and prepares the instanced skinning materials. A model that fails is skipped and
// counted; the layer then borrows another loaded person for those figures, or falls back to the
// plain figures when nothing loaded.
import {
  PEDESTRIAN_TINT_SLOTS,
  PEDESTRIAN_TINT_STRENGTH,
  type PedestrianTintSlot,
  type PersonData,
} from '@simtj/playback';
import { disposeScene, loadSceneWithGltfLoader, type LoadScene } from './gltf-scene';
import { createByteTracker, modelBytes, type ModelBytes } from './model-bytes';
import { DOG_MODEL_FILE, dogModelUrl, personModelUrl } from './model-urls';
import { toLambert, type StandardLike } from './paint-material';
import { bakeSkinnedAsset, releaseSourceScene, type SkinnedAsset } from './skinned-asset';
import { installSkinning } from './skinned-material';

/** Metres per unit of the dog model: a medium dog, about 0.9 m nose to tail and 0.55 m tall (assumption A-40). */
export const DOG_SCALE = 0.105;
/** Frames baked for the dog's walk loop (1.667 s at 30 fps). */
export const DOG_WALK_FRAMES = 50;
/** Cycle length in metres of the dog's gait, used for its phase (assumption A-40). */
export const DOG_STRIDE_METERS = 1.8;
export const DOG_CLIP = 'Walking';
/** The horizontal glTF axis the dog's nose points along. */
export const DOG_FORWARD = '-x' as const;
/** The bone the leash is tied to, in the dog model (sanitised name). */
export const DOG_NECK_BONE = 'Bone002';
export const PERSON_HAND_BONES = { left: 'hand_l', right: 'hand_r' } as const;

const isTintSlot = (slot: string): slot is PedestrianTintSlot =>
  (PEDESTRIAN_TINT_SLOTS as readonly string[]).includes(slot);

export interface PeopleLibrary {
  /** Loaded people by id. */
  people: ReadonlyMap<string, SkinnedAsset>;
  dog: SkinnedAsset | null;
  loadedCount: number;
  failedCount: number;
  /** Bytes of baked bone textures on the GPU. */
  boneTextureBytes: number;
  dispose(): void;
}

export interface LoadPeopleOptions {
  subset: readonly PersonData[];
  withDog: boolean;
  loadScene?: LoadScene;
  personUrl?: (file: string) => string | undefined;
  dogUrl?: () => string | undefined;
  /** Bytes received and expected so far, for the Loading_Overlay (26.4). */
  onProgress?: (bytes: ModelBytes) => void;
  /** Size of a people or dog file; defaults to the manifest. Tests inject their own. */
  bytesOf?: (folder: 'people' | 'animals', file: string) => number | null;
}

function bakePerson(loaded: Awaited<ReturnType<LoadScene>>, person: PersonData): SkinnedAsset {
  const clips: Record<string, number> = {};
  for (const [name, clip] of Object.entries(person.clips)) clips[name] = clip.frames;
  const asset = bakeSkinnedAsset(loaded, {
    id: person.id,
    slots: person.slots,
    clips,
    forward: person.facing,
    scale: 1,
    anchor: 'root',
    tracked: [PERSON_HAND_BONES.left, PERSON_HAND_BONES.right],
    makeMaterial: (slot: string, source: StandardLike) => {
      const material = toLambert(source, { paint: false, key: null });
      // Hair textures are neutral luminance: the colour comes from the tint, so the factor is dropped.
      if (slot === 'hair') material.color.set(1, 1, 1);
      return material;
    },
  });
  asset.parts.forEach((part) => {
    installSkinning(part.material, {
      boneTexture: asset.boneTexture,
      tintStrength: isTintSlot(part.slot) ? PEDESTRIAN_TINT_STRENGTH[part.slot] : null,
    });
  });
  return asset;
}

function bakeDog(loaded: Awaited<ReturnType<LoadScene>>): SkinnedAsset {
  const asset = bakeSkinnedAsset(loaded, {
    id: 'dog',
    slots: ['dog'],
    clips: { [DOG_CLIP]: DOG_WALK_FRAMES },
    // Measured in the app: the dog's nose points along glTF -X (the head bone Bone.003 sits at +x in
    // the bind pose, but the walk clip and the mesh face -X once skinned; checked against a front view).
    forward: DOG_FORWARD,
    scale: DOG_SCALE,
    anchor: 'bounds',
    tracked: [DOG_NECK_BONE],
    makeMaterial: (_slot, source) => toLambert(source, { paint: false, key: null }),
  });
  for (const part of asset.parts) {
    installSkinning(part.material, { boneTexture: asset.boneTexture, tintStrength: null });
  }
  return asset;
}

/** Loads and bakes the models of a run's plan. Never rejects. */
export async function loadPeopleLibrary(o: LoadPeopleOptions): Promise<PeopleLibrary> {
  const loadScene = o.loadScene ?? loadSceneWithGltfLoader;
  const personUrl = o.personUrl ?? personModelUrl;
  const dogUrl = o.dogUrl ?? dogModelUrl;
  const people = new Map<string, SkinnedAsset>();
  let failed = 0;
  const bytesOf = o.bytesOf ?? modelBytes;
  const bytes = createByteTracker((b) => o.onProgress?.(b));
  for (const person of o.subset) bytes.start(person.id, bytesOf('people', person.file));
  if (o.withDog) bytes.start('dog', bytesOf('animals', DOG_MODEL_FILE));
  const one = async (
    key: string,
    url: string | undefined,
    bake: (loaded: Awaited<ReturnType<LoadScene>>) => SkinnedAsset,
  ): Promise<SkinnedAsset | null> => {
    if (url === undefined) return null;
    try {
      const loaded = await loadScene(url, (n) => {
        bytes.update(key, n);
      });
      bytes.finish(key);
      try {
        const asset = bake(loaded);
        releaseSourceScene(loaded.scene);
        return asset;
      } catch {
        disposeScene(loaded.scene);
        return null;
      }
    } catch {
      return null;
    }
  };
  const results = await Promise.all([
    ...o.subset.map(async (person) => ({
      id: person.id,
      asset: await one(person.id, personUrl(person.file), (loaded) => bakePerson(loaded, person)),
    })),
    (async () => ({
      id: 'dog',
      asset: o.withDog ? await one('dog', dogUrl(), bakeDog) : null,
    }))(),
  ]);
  let dog: SkinnedAsset | null = null;
  for (const r of results) {
    if (r.id === 'dog') {
      dog = r.asset;
      if (o.withDog && r.asset === null) failed += 1;
    } else if (r.asset === null) failed += 1;
    else people.set(r.id, r.asset);
  }
  const all = [...people.values(), ...(dog === null ? [] : [dog])];
  let disposed = false;
  return {
    people,
    dog,
    loadedCount: all.length,
    failedCount: failed,
    boneTextureBytes: all.reduce((sum, a) => sum + a.boneTextureBytes, 0),
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const a of all) a.dispose();
      people.clear();
    },
  };
}

export { DOG_MODEL_FILE };
