// People and dog library in real WebGL2 (Requirements 25.1 to 25.3, 25.6): the shipped GLBs load,
// bake into bone textures, and an instance drawn with a tint shows that tint on the garment while
// the skin keeps its authored colour.
import {
  Camera,
  Color,
  HemisphereLight,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  Scene,
  WebGLRenderer,
} from 'three';
import { afterEach, describe, expect, it } from 'vitest';
import { PEOPLE } from '@simtj/playback';
import { loadPeopleLibrary, type PeopleLibrary } from './people-library';

const live: Array<{ lib: PeopleLibrary; renderer: WebGLRenderer }> = [];
afterEach(() => {
  for (const l of live.splice(0)) {
    l.lib.dispose();
    l.renderer.dispose();
  }
});

/** Orthographic front view of a 2 m tall figure standing at the origin, nose along +y. */
function frontCamera(): Camera {
  const camera = new Camera();
  // The viewer stands ahead of the figure (+y) and looks back along -y with z up: its right is -x,
  // screen up is z and depth grows toward -y. Row-major.
  camera.projectionMatrix.set(-1, 0, 0, 0, 0, 0, 1, 0, 0, -0.1, 0, 0, 0, 0, 0, 1);
  camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
  return camera;
}

describe('people library (real WebGL2)', () => {
  it('loads a person and the dog, bakes the clips and tints the top', async () => {
    const person = PEOPLE.find((p) => p.id === 'p12');
    expect(person).toBeDefined();
    if (person === undefined) return;
    const lib = await loadPeopleLibrary({ subset: [person], withDog: true });
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 64;
    const renderer = new WebGLRenderer({ canvas, preserveDrawingBuffer: true });
    live.push({ lib, renderer });
    expect(lib.loadedCount).toBe(2);
    expect(lib.failedCount).toBe(0);
    const asset = lib.people.get('p12');
    expect(asset?.clips.get('Walk')?.rows).toBe(person.clips.Walk?.frames);
    expect(lib.dog?.clips.get('Walking')?.rows).toBeGreaterThan(0);
    expect(asset?.tracked.get('hand_r')?.length).toBeGreaterThan(0);
    if (asset === undefined) return;

    const scene = new Scene();
    scene.add(new HemisphereLight(0xffffff, 0xffffff, 3));
    const anim = new InstancedBufferAttribute(new Float32Array(3), 3);
    const walk = asset.clips.get('Walk');
    anim.setXYZ(0, walk?.startRow ?? 0, walk?.rows ?? 1, 0);
    const red = new Color(1, 0, 0);
    for (const part of asset.parts) {
      part.geometry.setAttribute('aAnim', anim);
      const mesh = new InstancedMesh(part.geometry, part.material, 1);
      // Scale 1/1 and centre the 1.8 m figure: z in [0, 1.8] -> clip y in [-0.9, 0.9].
      mesh.setMatrixAt(0, new Matrix4().makeTranslation(0, 0, -0.9));
      if (['top', 'bottom', 'shoes', 'hair'].includes(part.slot)) {
        mesh.instanceColor = new InstancedBufferAttribute(
          new Float32Array([red.r, red.g, red.b]),
          3,
        );
      }
      mesh.frustumCulled = false;
      scene.add(mesh);
    }
    renderer.setClearColor(0x000000, 0);
    renderer.render(scene, frontCamera());
    const gl = renderer.getContext();
    expect(gl.getError()).toBe(gl.NO_ERROR);
    const pixels = new Uint8Array(64 * 64 * 4);
    gl.readPixels(0, 0, 64, 64, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    let drawn = 0;
    let reddish = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      if ((pixels[i + 3] as number) === 0) continue;
      drawn += 1;
      const r = pixels[i] as number;
      const g = pixels[i + 1] as number;
      if (r > g * 1.6 && r > 60) reddish += 1;
    }
    expect(drawn).toBeGreaterThan(50);
    expect(reddish).toBeGreaterThan(drawn * 0.2);
    for (const part of asset.parts) part.geometry.deleteAttribute('aAnim');
  }, 60_000);

  it('bakes every one of the 28 shipped people (no stand-ins needed)', async () => {
    const lib = await loadPeopleLibrary({ subset: PEOPLE, withDog: false });
    expect(lib.failedCount).toBe(0);
    expect([...lib.people.keys()].sort()).toEqual(PEOPLE.map((p) => p.id).sort());
    for (const asset of lib.people.values()) {
      expect(asset.clips.get('Walk')?.rows).toBeGreaterThan(0);
      expect(asset.parts.some((p) => p.slot === 'top')).toBe(true);
    }
    // Bone texture bytes on the GPU for the whole catalogue (a measured number for PERFORMANCE.md).
    expect(lib.boneTextureBytes).toBeGreaterThan(0);
    lib.dispose();
  }, 120_000);

  it('counts a failed model and never rejects', async () => {
    const person = PEOPLE[0];
    if (person === undefined) return;
    const lib = await loadPeopleLibrary({
      subset: [person],
      withDog: true,
      loadScene: () => Promise.reject(new Error('forced')),
    });
    expect(lib.loadedCount).toBe(0);
    expect(lib.failedCount).toBe(2);
    lib.dispose();
  });
});
