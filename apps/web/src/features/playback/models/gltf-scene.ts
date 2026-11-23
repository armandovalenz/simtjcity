// One place that turns a GLB URL into a three.js scene and says how it failed. Tests inject their
// own `LoadScene` so the factories can be exercised without a network or a GPU.
import { TextureLoader, type AnimationClip, type Object3D } from 'three';
import { GLTFLoader, type GLTFParser } from 'three/addons/loaders/GLTFLoader.js';

export interface LoadedScene {
  scene: Object3D;
  animations: readonly AnimationClip[];
}
/** `onProgress` receives the bytes received so far (the Loading_Overlay's byte counter, 26.4). */
export type LoadScene = (
  url: string,
  onProgress?: (loadedBytes: number) => void,
) => Promise<LoadedScene>;

/**
 * A GLTFLoader that fits the deployed Content-Security-Policy (`infrastructure/cdk/lib/csp.ts`):
 *   - the GLB itself is a same-origin Vite asset URL: `connect-src 'self'`;
 *   - an image embedded in a GLB becomes a `blob:` object URL. GLTFLoader's default ImageBitmapLoader
 *     reads it with `fetch()`, which `connect-src` governs and the policy does not allow for `blob:`.
 *     The plugin below swaps in TextureLoader, which decodes through an <img> element, which
 *     `img-src ... blob:` already allows. The cost is decoding on the main thread (WebP, 512 px).
 *   - the WebP support probe uses a `data:` image: `img-src data:` allows it.
 *   - no Draco, meshopt or KTX2 decoder is registered: those need WebAssembly or a worker that the
 *     policy does not allow, and no shipped file uses them (checked by `assets-licences.test.ts`).
 */
export function createCspSafeGltfLoader(): GLTFLoader {
  const loader = new GLTFLoader();
  loader.register((parser: GLTFParser) => {
    (parser as unknown as { textureLoader: TextureLoader }).textureLoader = new TextureLoader(
      parser.options.manager,
    );
    return { name: 'simtj-csp-image-decoder' };
  });
  return loader;
}

/** The default loader: same-origin fetch, embedded images through <img> (see above). */
export const loadSceneWithGltfLoader: LoadScene = async (url, onProgress) => {
  const gltf = await createCspSafeGltfLoader().loadAsync(
    url,
    onProgress === undefined
      ? undefined
      : (event) => {
          onProgress(event.loaded);
        },
  );
  return { scene: gltf.scene, animations: gltf.animations };
};

/**
 * Frees the geometry and materials of a loaded scene, and its textures unless `keepTextures` is set
 * (the baked parts share the source textures).
 */
export function disposeScene(root: Object3D, keepTextures = false): void {
  root.traverse((object) => {
    const mesh = object as Partial<{ geometry: { dispose(): void }; material: unknown }>;
    mesh.geometry?.dispose();
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of materials as Array<Record<string, unknown> | undefined>) {
      if (m === undefined) continue;
      for (const value of keepTextures ? [] : Object.values(m)) {
        const texture = value as { isTexture?: boolean; dispose?: () => void } | null;
        if (texture?.isTexture === true) texture.dispose?.();
      }
      (m as { dispose?: () => void }).dispose?.();
    }
  });
}
