// Congestion flow layer (Requirement 28, P1). A MapLibre custom layer that draws every drivable road
// segment as a flat rectangular ribbon with rounded ends, in ONE batched mesh (one draw call), in the
// map's own WebGL2 context (skill `maplibre-threejs-overlay`: no second canvas, `autoClear = false`,
// `resetState()` before each render, dispose on `onRemove`).
//
// Motion is read from the Simulation_Clock snapshot, never from frame time: the shader scrolls its
// bands by `rate * timeSeconds`, so playback paused or blocked means a still ribbon, and playback
// speed scales the motion. Reduced motion freezes the offset: static ribbons with direction
// chevrons. An edge without data is a static, flat ribbon with no bands.
//
// Order: added below the signal heads, the highlight, buildings, pedestrians and the Vehicle_Layer
// (see `CONGESTION_ANCHORS`) and above the lane surfaces, markings and arrows. The ribbon does not
// write depth, so a vehicle, a signal head or a building drawn after it is never clipped by it.
import type { CustomLayerInterface, CustomRenderMethodInput, Map as MlMap } from 'maplibre-gl';
import {
  BufferAttribute,
  BufferGeometry,
  Camera,
  DoubleSide,
  Matrix4,
  Mesh,
  NormalBlending,
  Scene,
  ShaderMaterial,
  WebGLRenderer,
} from 'three';
import {
  FLOW_BAND_LIGHTEN,
  FLOW_BAND_MAX_ALPHA,
  FLOW_FAR_BODY_ALPHA,
  FLOW_FAR_WIDEN_METERS,
  flowZoomEmphasis,
  TERRAIN_EXAGGERATION,
  type ElevationSampler,
  type SimulationClock,
} from '@simtj/playback';
import { chooseCongestionAnchor, type CongestionMap } from './congestion-layer';
import type { FlowBuffers } from './congestion-flow-data';
import type { BridgeHeightField } from '../bridges/bridge-match';
import { LAYER_IDS } from './layer-ids';
import { tolerateRemovedMap } from './map-removed';
import { createPlacement, lngLatToLocal, type LngLat } from './placement';

/**
 * Height above the road surface, in metres, at a zoom level. Zoom-scaled because depth precision
 * thins out as the camera moves away: 4 cm up close, growing to 2.5 m at city scale where a pixel
 * is tens of metres. Together with the material's polygon offset this keeps the ribbon off the
 * road without z-fighting.
 */
export function ribbonLiftMeters(zoom: number): number {
  if (!Number.isFinite(zoom)) return 0.04;
  return Math.min(2.5, Math.max(0.04, 0.04 * 2 ** (18 - zoom)));
}

export const FLOW_VERTEX_SHADER = /* glsl */ `
attribute vec2 aUv;
attribute vec4 aColor;
attribute vec4 aFlow;
attribute vec2 aSpread;
uniform float uLift;
uniform float uWiden;
varying vec2 vUv;
varying vec4 vColor;
varying vec4 vFlow;
void main() {
  vUv = aUv;
  vColor = aColor;
  vFlow = aFlow;
  vec3 p = position;
  // Zoomed out the ribbon grows toward its lane edges, so the flow reads as a line, not a hairline.
  p.xy += aSpread * uWiden;
  p.z += uLift;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}
`;

// aFlow = [rate m/s, spacing m, pulse 0..1, animated 0|1]; aColor = [legend rgb, level opacity].
// uMotion is 1 when the bands may move and 0 under reduced motion: with 0 the same pattern is drawn
// at offset 0, so the V-shaped chevrons (tip toward travel) stay and nothing scrolls.
// uEmphasis is `flowZoomEmphasis(zoom)`: 0 close up, 1 zoomed out, where a ribbon with data is drawn
// near-opaque (FLOW_FAR_BODY_ALPHA). "No data" keeps its faint ramp alpha at every zoom.
export const FLOW_FRAGMENT_SHADER = /* glsl */ `
uniform float uTime;
uniform float uMotion;
uniform float uEmphasis;
varying vec2 vUv;
varying vec4 vColor;
varying vec4 vFlow;
void main() {
  float across = abs(vUv.y);
  // A soft edge only: the body is flat, then fades over the outer part of the strip.
  float mask = 1.0 - smoothstep(mix(0.7, 0.85, uEmphasis), 1.0, across);
  float level = vFlow.w > 0.5 ? mix(vColor.a, ${FLOW_FAR_BODY_ALPHA.toFixed(2)}, uEmphasis) : vColor.a;
  float body = mask * level;
  float outA = body;
  vec3 rgb = vColor.rgb;
  if (vFlow.w > 0.5) {
    float spacing = max(vFlow.y, 1.0);
    float offset = vFlow.x * uTime * uMotion;
    // The band centre lags toward the lane edges: a chevron whose tip points the way traffic goes.
    float s = (vUv.x + across * 1.6 - offset) / spacing;
    float d = abs(fract(s + 0.5) - 0.5);
    float w = 0.06;
    float band = exp(-pow(d / w, 2.0)) * (1.0 - smoothstep(0.35, 0.8, across));
    float breathe = 1.0 - vFlow.z * 0.3 * (0.5 + 0.5 * sin(uTime * 2.2 * uMotion - vUv.x * 0.35));
    // A thin highlight: the class color lightened, never more than FLOW_BAND_MAX_ALPHA.
    float bandA = ${FLOW_BAND_MAX_ALPHA.toFixed(2)} * band * breathe * mask;
    vec3 hl = mix(rgb, vec3(1.0), ${FLOW_BAND_LIGHTEN.toFixed(2)});
    outA = body + bandA * (1.0 - body);
    if (outA > 0.0) rgb = (rgb * body + hl * bandA * (1.0 - body)) / outA;
  }
  if (outA < 0.004) discard;
  // The map's framebuffer holds premultiplied alpha.
  gl_FragColor = vec4(rgb * outA, outA);
}
`;
export interface CongestionFlowOptions {
  id: typeof LAYER_IDS.congestion;
  /** Study area bounding box centre: the origin of the scene metres. */
  origin: LngLat;
  clock: Pick<SimulationClock, 'snapshot'>;
  buffers: FlowBuffers;
  /** Reduced_Motion, read on every frame (21.9, 21.10). */
  reducedMotion: () => boolean;
  /** Terrain sampler for the ribbon heights; `null` while the terrain is off. */
  elevation?: () => ElevationSampler | null;
  /** Bridge decks: ribbons of edges on a deck follow its height (visual only). */
  bridges?: () => BridgeHeightField;
  onError: (e: unknown) => void;
}

/** What a test or the UI can read back from the layer. */
export interface CongestionFlowState {
  vertexCount: number;
  triangleCount: number;
  drawCalls: number;
  /** The `uTime` last handed to the shader (simulation seconds). */
  time: number;
  /** 1 when the bands may scroll, 0 under reduced motion. */
  motion: number;
  lift: number;
  /** `flowZoomEmphasis` of the last frame: 0 close up, 1 zoomed out. */
  emphasis: number;
  contextLost: boolean;
  disposed: boolean;
}

export interface CongestionFlowLayer extends CustomLayerInterface {
  id: typeof LAYER_IDS.congestion;
  setTerrainOn(on: boolean): void;
  /** Resample terrain heights and redraw (a terrain tile arrived). */
  invalidate(): void;
  state(): CongestionFlowState;
  renderer(): WebGLRenderer | null;
}

export function createCongestionFlowLayer(o: CongestionFlowOptions): CongestionFlowLayer {
  const placement = createPlacement(o.origin);
  const originMatrix = new Matrix4().fromArray(placement.originMatrix);
  const mvp = new Matrix4();
  const b = o.buffers;
  const scratch = new Float64Array(3);
  const heights = new Float32Array(b.vertexCount);
  let terrainOn = false;
  let heightsDirty = false;
  let bridgeVersion = 0;
  let mapRef: MlMap | null = null;
  let canvasRef: HTMLCanvasElement | null = null;
  let renderer: WebGLRenderer | null = null;
  let scene: Scene | null = null;
  let camera: Camera | null = null;
  let mesh: Mesh<BufferGeometry, ShaderMaterial> | null = null;
  let contextLost = false;
  let disposed = false;
  let lastTime = 0;
  let lastMotion = 1;
  let lastLift = 0;
  let lastEmphasis = 0;
  let drawCalls = 0;

  const report = (e: unknown): void => {
    o.onError(e);
  };

  /** Scene metres for every vertex: east, north from the placement, up from the terrain heights. */
  function fillPositions(target: Float32Array): void {
    const field = o.bridges?.() ?? null;
    bridgeVersion = field?.version ?? 0;
    const lifted = field !== null && field.edgeIds.size > 0 ? field : null;
    for (let i = 0; i < b.vertexCount; i += 1) {
      const ground = heights[i] as number;
      const edgeId = lifted === null ? undefined : b.edgeIds[b.edgeOfVertex[i] as number];
      const z =
        lifted !== null && edgeId !== undefined && lifted.edgeIds.has(edgeId)
          ? lifted.zOnEdge(edgeId, b.uv[2 * i] as number, ground)
          : ground;
      lngLatToLocal(
        placement,
        [b.lngLat[2 * i] as number, b.lngLat[2 * i + 1] as number],
        z,
        scratch,
      );
      target[3 * i] = scratch[0] as number;
      target[3 * i + 1] = scratch[1] as number;
      target[3 * i + 2] = scratch[2] as number;
    }
  }

  function resampleHeights(): void {
    heightsDirty = false;
    const sampler = o.elevation?.() ?? null;
    if (!terrainOn || sampler === null) {
      heights.fill(0);
    } else {
      // The vertices of a ribbon are a few metres apart: sampling every vertex keeps it on the slope.
      for (let i = 0; i < b.vertexCount; i += 1) {
        const elevation = sampler([b.lngLat[2 * i] as number, b.lngLat[2 * i + 1] as number]);
        // The exaggeration is applied here, once (14.10); a tile not loaded keeps the last height (14.12).
        if (elevation !== undefined) heights[i] = elevation * TERRAIN_EXAGGERATION;
      }
    }
    if (mesh !== null) {
      const attribute = mesh.geometry.getAttribute('position') as BufferAttribute;
      fillPositions(attribute.array as Float32Array);
      attribute.needsUpdate = true;
    }
  }

  function build(): void {
    const geometry = new BufferGeometry();
    const position = new Float32Array(3 * b.vertexCount);
    fillPositions(position);
    geometry.setAttribute('position', new BufferAttribute(position, 3));
    geometry.setAttribute('aUv', new BufferAttribute(b.uv, 2));
    geometry.setAttribute('aColor', new BufferAttribute(b.color, 4));
    geometry.setAttribute('aFlow', new BufferAttribute(b.flow, 4));
    geometry.setAttribute('aSpread', new BufferAttribute(b.spread, 2));
    geometry.setIndex(new BufferAttribute(b.indices, 1));
    const material = new ShaderMaterial({
      vertexShader: FLOW_VERTEX_SHADER,
      fragmentShader: FLOW_FRAGMENT_SHADER,
      uniforms: {
        uTime: { value: 0 },
        uMotion: { value: 1 },
        uLift: { value: 0 },
        uEmphasis: { value: 0 },
        uWiden: { value: 0 },
      },
      transparent: true,
      premultipliedAlpha: true,
      blending: NormalBlending,
      side: DoubleSide,
      // Test against the map's depth (buildings, terrain) but never write: later layers are not clipped.
      depthTest: true,
      depthWrite: false,
      // Pulled toward the camera in depth, against z-fighting with the road surface.
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    mesh = new Mesh(geometry, material);
    mesh.frustumCulled = false;
    mesh.matrixAutoUpdate = false;
    scene = new Scene();
    scene.add(mesh);
  }

  function disposeGpu(): void {
    if (mesh !== null) {
      scene?.remove(mesh);
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
    mesh = null;
    scene?.clear();
    renderer?.dispose();
    renderer = null;
    scene = null;
    camera = null;
  }

  const onLost = (e: Event): void => {
    // Keep the browser from discarding the context for good, and stop drawing until it is back.
    e.preventDefault();
    contextLost = true;
  };

  function create(map: MlMap, gl: WebGL2RenderingContext): void {
    renderer = new WebGLRenderer({ canvas: map.getCanvas(), context: gl, antialias: true });
    renderer.autoClear = false;
    build();
    camera = new Camera();
    camera.matrixAutoUpdate = false;
  }

  const onRestored = (): void => {
    // The GPU objects died with the context; the CPU buffers did not. Build them again.
    contextLost = false;
    if (mapRef === null) return;
    try {
      disposeGpu();
      const map = mapRef;
      const gl = map.getCanvas().getContext('webgl2');
      if (gl !== null) create(map, gl);
      heightsDirty = true;
      map.triggerRepaint();
    } catch (e) {
      report(e);
    }
  };

  const layer: CongestionFlowLayer = {
    id: o.id,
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
        if (heightsDirty || (o.bridges?.().version ?? 0) !== bridgeVersion) resampleHeights();
      } catch (e) {
        report(e);
      }
    },
    render(_gl: WebGL2RenderingContext, args: CustomRenderMethodInput): void {
      if (renderer === null || scene === null || camera === null || mesh === null) return;
      if (contextLost) return;
      try {
        mvp.fromArray(args.defaultProjectionData.mainMatrix);
        camera.projectionMatrix.copy(mvp.multiply(originMatrix));
        camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
        const uniforms = mesh.material.uniforms as Record<string, { value: number }>;
        // Simulation time from the clock, so the bands hold still with the clock and follow its speed.
        lastTime = o.clock.snapshot().timeSeconds;
        lastMotion = o.reducedMotion() ? 0 : 1;
        const zoom = mapRef?.getZoom() ?? 18;
        lastLift = ribbonLiftMeters(zoom);
        lastEmphasis = flowZoomEmphasis(zoom);
        (uniforms['uTime'] as { value: number }).value = lastTime;
        (uniforms['uMotion'] as { value: number }).value = lastMotion;
        (uniforms['uLift'] as { value: number }).value = lastLift;
        (uniforms['uEmphasis'] as { value: number }).value = lastEmphasis;
        (uniforms['uWiden'] as { value: number }).value = lastEmphasis * FLOW_FAR_WIDEN_METERS;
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
    setTerrainOn(on: boolean): void {
      terrainOn = on;
      heightsDirty = true;
      mapRef?.triggerRepaint();
    },
    invalidate(): void {
      if (terrainOn) heightsDirty = true;
      mapRef?.triggerRepaint();
    },
    state() {
      return {
        vertexCount: b.vertexCount,
        triangleCount: b.indices.length / 3,
        drawCalls,
        time: lastTime,
        motion: lastMotion,
        lift: lastLift,
        emphasis: lastEmphasis,
        contextLost,
        disposed,
      };
    },
    renderer: () => renderer,
  };
  return layer;
}

/** Adds the layer below the first anchor that exists, else below the first label, and returns its remover. */
export function mountCongestionFlow(
  map: CongestionMap,
  layer: CongestionFlowLayer,
  beforeId?: string,
): () => void {
  const firstSymbol = map.getStyle?.().layers.find((l) => l.type === 'symbol')?.id;
  map.addLayer(
    layer,
    beforeId !== undefined && map.getLayer(beforeId) !== undefined
      ? beforeId
      : (chooseCongestionAnchor(map) ?? firstSymbol),
  );
  return () => {
    tolerateRemovedMap(() => {
      if (map.getLayer(LAYER_IDS.congestion) !== undefined) map.removeLayer(LAYER_IDS.congestion);
    });
  };
}
