// Bridge_Layer: the decks, piers and ground shadows of the bridge chains, and the lifted lanes of
// the network edges on them, drawn with Three.js in a MapLibre custom layer that shares the map's
// WebGL2 context (skill `maplibre-threejs-overlay`: `autoClear = false`, `resetState()` before each
// render, origin-relative metres, dispose on `onRemove`, rebuild after a context restore).
//
// Three merged meshes, one draw call each: lit concrete, the road surface and the soft shadow. The
// GPU geometry is rebuilt only when `setMeshes` hands over new CPU buffers; a frame only copies the
// camera matrix and two uniforms, so nothing is allocated per frame. Opaque meshes test and write
// depth, so a higher deck hides a lower one and vehicles under a deck are hidden by it.
import type { CustomLayerInterface, CustomRenderMethodInput, Map as MlMap } from 'maplibre-gl';
import {
  BufferAttribute,
  BufferGeometry,
  Camera,
  Color,
  DirectionalLight,
  DoubleSide,
  HemisphereLight,
  Matrix4,
  Mesh,
  MeshLambertMaterial,
  NormalBlending,
  Scene,
  ShaderMaterial,
  SRGBColorSpace,
  WebGLRenderer,
  type Material,
} from 'three';
import { ASPHALT_COLOR, MARKING_COLOR } from '@simtj/playback';
import { createPlacement, lngLatToLocal, type LngLat } from '../layers/placement';
import { ribbonLiftMeters } from '../layers/congestion-flow-layer';
import type { BridgeMeshes } from './bridge-mesh';

export const BRIDGE_LAYER_ID = 'simtj-pb-bridges';
/** Below this zoom no deck is drawn and the basemap keeps its own bridge lines. */
export const BRIDGE_MIN_ZOOM = 12;

/** Unit vector toward the sun, from the atmosphere's map-anchored light (azimuth 210°, polar 35°). */
export const SUN_DIRECTION: readonly [number, number, number] = (() => {
  const az = (210 * Math.PI) / 180;
  const polar = (35 * Math.PI) / 180;
  return [Math.sin(polar) * Math.sin(az), Math.sin(polar) * Math.cos(az), Math.cos(polar)] as const;
})();

function glslColor(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => (v / 255).toFixed(4));
  return `vec3(${c.join(', ')})`;
}

export const ROAD_VERTEX_SHADER = /* glsl */ `
attribute vec2 aUv;
attribute vec4 aRoad;
uniform float uLaneLift;
varying vec2 vUv;
varying vec4 vRoad;
void main() {
  vUv = aUv;
  vRoad = aRoad;
  vec3 p = position;
  // Lifted lanes sit just above the deck top and the ground, under the congestion ribbons.
  if (aRoad.z > 0.5) p.z += uLaneLift;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}
`;

// aRoad = [half carriageway width m, lanes, kind (0 deck top, 1 lifted lane), two-way 0|1].
// Asphalt and white markings as the ground scene draws them; the deck's shoulders are concrete.
export const ROAD_FRAGMENT_SHADER = /* glsl */ `
uniform float uMarkings;
varying vec2 vUv;
varying vec4 vRoad;
void main() {
  float halfW = max(vRoad.x, 0.5);
  float lanes = max(vRoad.y, 1.0);
  float v = vUv.y;
  float av = abs(v);
  float aa = max(fwidth(v), 1e-4);
  vec3 asphalt = ${glslColor(ASPHALT_COLOR)} * 1.25;
  vec3 curb = ${glslColor('#CFCAC1')};
  float outside = smoothstep(halfW - aa, halfW + aa, av);
  vec3 col = mix(asphalt, curb, outside);
  float edgeD = abs(av - (halfW - 0.3));
  float edgeLine = 1.0 - smoothstep(0.075 - aa, 0.075 + aa, edgeD);
  float laneW = 2.0 * halfW / lanes;
  float x = (v + halfW) / laneW;
  float k = floor(x + 0.5);
  float divD = abs(x - k) * laneW;
  float inner = step(0.5, k) * step(k, lanes - 0.5);
  float dash = step(fract(vUv.x / 9.0), 0.333);
  float centre = (vRoad.w > 0.5 && abs(k - lanes * 0.5) < 0.01) ? 1.0 : 0.0;
  float divider = (1.0 - smoothstep(0.075 - aa, 0.075 + aa, divD)) * inner * max(dash, centre);
  float mark = max(edgeLine, divider) * uMarkings * (1.0 - outside);
  col = mix(col, ${glslColor(MARKING_COLOR)}, mark);
  gl_FragColor = vec4(col, 1.0);
}
`;

export const SHADOW_VERTEX_SHADER = /* glsl */ `
attribute float aAlpha;
varying float vAlpha;
void main() {
  vAlpha = aAlpha;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

export const SHADOW_FRAGMENT_SHADER = /* glsl */ `
varying float vAlpha;
void main() {
  if (vAlpha < 0.003) discard;
  // Premultiplied: a cool dark grey, never black.
  vec3 c = vec3(0.09, 0.10, 0.13);
  gl_FragColor = vec4(c * vAlpha, vAlpha);
}
`;

export interface BridgeLayerState {
  readonly triangles: number;
  readonly vertices: number;
  readonly drawCalls: number;
  /** Milliseconds the last GPU upload took (positions converted to scene metres). */
  readonly uploadMs: number;
  readonly builds: number;
  readonly contextLost: boolean;
  readonly disposed: boolean;
}

export interface BridgeLayerOptions {
  /** Study area bounding box centre: the origin of the scene metres. */
  origin: LngLat;
  onError: (e: unknown) => void;
  nowMs?: () => number;
}

export interface BridgeLayer extends CustomLayerInterface {
  id: typeof BRIDGE_LAYER_ID;
  /** New CPU buffers (`null` draws nothing). Kept for a context restore. */
  setMeshes(meshes: BridgeMeshes | null): void;
  state(): BridgeLayerState;
  renderer(): WebGLRenderer | null;
}

/** Marking opacity by zoom: none below 15.5, full from 17 (the ground scene's marking zoom). */
export function markingFade(zoom: number): number {
  return Math.min(1, Math.max(0, (zoom - 15.5) / 1.5));
}

export function createBridgeLayer(o: BridgeLayerOptions): BridgeLayer {
  const placement = createPlacement(o.origin);
  const originMatrix = new Matrix4().fromArray(placement.originMatrix);
  const mvp = new Matrix4();
  const scratch = new Float64Array(3);
  const nowMs = o.nowMs ?? (() => performance.now());
  let meshes: BridgeMeshes | null = null;
  let dirty = false;
  let mapRef: MlMap | null = null;
  let canvasRef: HTMLCanvasElement | null = null;
  let renderer: WebGLRenderer | null = null;
  let scene: Scene | null = null;
  let camera: Camera | null = null;
  let concrete: Mesh<BufferGeometry, MeshLambertMaterial> | null = null;
  let road: Mesh<BufferGeometry, ShaderMaterial> | null = null;
  let shadow: Mesh<BufferGeometry, ShaderMaterial> | null = null;
  let contextLost = false;
  let disposed = false;
  let drawCalls = 0;
  let uploadMs = 0;
  let builds = 0;

  const toScene = (position: Float64Array): Float32Array => {
    const out = new Float32Array(position.length);
    for (let i = 0; i < position.length; i += 3) {
      lngLatToLocal(
        placement,
        [position[i] as number, position[i + 1] as number],
        position[i + 2] as number,
        scratch,
      );
      out[i] = scratch[0] as number;
      out[i + 1] = scratch[1] as number;
      out[i + 2] = scratch[2] as number;
    }
    return out;
  };

  function createMeshes(): void {
    const concreteMaterial = new MeshLambertMaterial({ vertexColors: true, side: DoubleSide });
    const roadMaterial = new ShaderMaterial({
      vertexShader: ROAD_VERTEX_SHADER,
      fragmentShader: ROAD_FRAGMENT_SHADER,
      uniforms: { uMarkings: { value: 1 }, uLaneLift: { value: 0.05 } },
      side: DoubleSide,
      depthTest: true,
      depthWrite: true,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const shadowMaterial = new ShaderMaterial({
      vertexShader: SHADOW_VERTEX_SHADER,
      fragmentShader: SHADOW_FRAGMENT_SHADER,
      transparent: true,
      premultipliedAlpha: true,
      blending: NormalBlending,
      side: DoubleSide,
      depthTest: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    concrete = new Mesh(new BufferGeometry(), concreteMaterial);
    road = new Mesh(new BufferGeometry(), roadMaterial);
    shadow = new Mesh(new BufferGeometry(), shadowMaterial);
    for (const m of [shadow, concrete, road]) {
      m.frustumCulled = false;
      m.matrixAutoUpdate = false;
    }
    shadow.renderOrder = 0;
    concrete.renderOrder = 1;
    road.renderOrder = 2;
    scene = new Scene();
    scene.add(new HemisphereLight(0xffffff, 0x9a958c, 1.5));
    const sun = new DirectionalLight(0xfff4e0, 1.5);
    sun.position.set(SUN_DIRECTION[0] * 100, SUN_DIRECTION[1] * 100, SUN_DIRECTION[2] * 100);
    scene.add(sun, shadow, concrete, road);
  }

  /** Replaces the three geometries with the current CPU buffers (or empties them). */
  function upload(): void {
    dirty = false;
    if (concrete === null || road === null || shadow === null) return;
    const started = nowMs();
    concrete.geometry.dispose();
    road.geometry.dispose();
    shadow.geometry.dispose();
    const cg = new BufferGeometry();
    const rg = new BufferGeometry();
    const sg = new BufferGeometry();
    if (meshes !== null) {
      const c = meshes.concrete;
      cg.setAttribute('position', new BufferAttribute(toScene(c.position), 3));
      cg.setAttribute('normal', new BufferAttribute(c.normal, 3));
      // The buffers hold sRGB; the lit material works in linear light.
      const linear = new Float32Array(c.color.length);
      const tmp = new Color();
      for (let i = 0; i < c.color.length; i += 3) {
        tmp.setRGB(
          c.color[i] as number,
          c.color[i + 1] as number,
          c.color[i + 2] as number,
          SRGBColorSpace,
        );
        linear[i] = tmp.r;
        linear[i + 1] = tmp.g;
        linear[i + 2] = tmp.b;
      }
      cg.setAttribute('color', new BufferAttribute(linear, 3));
      cg.setIndex(new BufferAttribute(c.index, 1));
      const r = meshes.road;
      rg.setAttribute('position', new BufferAttribute(toScene(r.position), 3));
      rg.setAttribute('aUv', new BufferAttribute(r.uv, 2));
      rg.setAttribute('aRoad', new BufferAttribute(r.road, 4));
      rg.setIndex(new BufferAttribute(r.index, 1));
      const s = meshes.shadow;
      sg.setAttribute('position', new BufferAttribute(toScene(s.position), 3));
      sg.setAttribute('aAlpha', new BufferAttribute(s.alpha, 1));
      sg.setIndex(new BufferAttribute(s.index, 1));
    }
    concrete.geometry = cg;
    road.geometry = rg;
    shadow.geometry = sg;
    builds += 1;
    uploadMs = nowMs() - started;
  }

  function disposeGpu(): void {
    for (const m of [concrete, road, shadow]) {
      if (m === null) continue;
      scene?.remove(m);
      m.geometry.dispose();
      (m.material as Material).dispose();
    }
    concrete = null;
    road = null;
    shadow = null;
    scene?.clear();
    renderer?.dispose();
    renderer = null;
    scene = null;
    camera = null;
  }

  const report = (e: unknown): void => {
    o.onError(e);
  };

  function create(map: MlMap, gl: WebGL2RenderingContext): void {
    renderer = new WebGLRenderer({ canvas: map.getCanvas(), context: gl, antialias: true });
    renderer.autoClear = false;
    createMeshes();
    camera = new Camera();
    camera.matrixAutoUpdate = false;
    dirty = true;
  }

  const onLost = (e: Event): void => {
    e.preventDefault();
    contextLost = true;
  };
  const onRestored = (): void => {
    // GPU objects died with the context; the CPU buffers did not.
    contextLost = false;
    if (mapRef === null) return;
    try {
      disposeGpu();
      const gl = mapRef.getCanvas().getContext('webgl2');
      if (gl !== null) create(mapRef, gl);
      mapRef.triggerRepaint();
    } catch (e) {
      report(e);
    }
  };

  const triangles = (): number =>
    meshes === null
      ? 0
      : (meshes.concrete.index.length + meshes.road.index.length + meshes.shadow.index.length) / 3;

  return {
    id: BRIDGE_LAYER_ID,
    type: 'custom',
    renderingMode: '3d',
    onAdd(map: MlMap, gl: WebGL2RenderingContext): void {
      mapRef = map;
      disposed = false;
      contextLost = false;
      try {
        create(map, gl);
        canvasRef = map.getCanvas();
        canvasRef.addEventListener('webglcontextlost', onLost);
        canvasRef.addEventListener('webglcontextrestored', onRestored);
      } catch (e) {
        report(e);
      }
    },
    prerender(): void {
      try {
        if (dirty && !contextLost) upload();
      } catch (e) {
        report(e);
      }
    },
    render(_gl: WebGL2RenderingContext, args: CustomRenderMethodInput): void {
      if (renderer === null || scene === null || camera === null || road === null) return;
      if (contextLost || meshes === null) return;
      const zoom = mapRef?.getZoom() ?? 18;
      if (zoom < BRIDGE_MIN_ZOOM) return;
      try {
        mvp.fromArray(args.defaultProjectionData.mainMatrix);
        camera.projectionMatrix.copy(mvp.multiply(originMatrix));
        camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
        const uniforms = road.material.uniforms as Record<string, { value: number }>;
        (uniforms['uMarkings'] as { value: number }).value = markingFade(zoom);
        // Half the congestion ribbon lift: the lanes sit under the ribbons and over the deck top.
        (uniforms['uLaneLift'] as { value: number }).value = 0.5 * ribbonLiftMeters(zoom) + 0.03;
        renderer.resetState();
        renderer.render(scene, camera);
        drawCalls = renderer.info.render.calls;
      } catch (e) {
        report(e);
      }
    },
    onRemove(): void {
      disposed = true;
      canvasRef?.removeEventListener('webglcontextlost', onLost);
      canvasRef?.removeEventListener('webglcontextrestored', onRestored);
      canvasRef = null;
      disposeGpu();
      mapRef = null;
    },
    setMeshes(next: BridgeMeshes | null): void {
      meshes = next;
      dirty = true;
      mapRef?.triggerRepaint();
    },
    state() {
      return {
        triangles: triangles(),
        vertices: meshes?.stats.vertices ?? 0,
        drawCalls,
        uploadMs,
        builds,
        contextLost,
        disposed,
      };
    },
    renderer: () => renderer,
  };
}
