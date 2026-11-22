// Pedestrian_Layer (Requirements 23.1 to 23.3, 23.7, 23.13 to 23.15, 23.21, 23.25, 23.26). A MapLibre
// custom layer with its OWN Three.js renderer on the map's WebGL2 context (PB-30), following the
// `maplibre-threejs-overlay` skill: `autoClear = false`, `resetState()` before each render, three
// InstancedMesh objects, disposal in `onRemove`. It reads only the plan (built from the run ID and the
// roads), the Pedestrian_Time, the zoom, the terrain heights and Reduced_Motion. It imports nothing from
// the Vehicle_Layer, the Telemetry_Layer or the Congestion_Layer and reads no traffic data (23.7, 23.8).
import type { CustomLayerInterface, CustomRenderMethodInput, Map as MlMap } from 'maplibre-gl';
import {
  Camera,
  DirectionalLight,
  HemisphereLight,
  Matrix4,
  Quaternion,
  Scene,
  Vector3,
  WebGLRenderer,
} from 'three';
import {
  PEDESTRIAN_FADE_ZOOM_END,
  PEDESTRIAN_FADE_ZOOM_START,
  PEDESTRIAN_MAX_VISUAL_SPEED,
  TERRAIN_EXAGGERATION,
  advancePedestrianTime,
  pedestrianOpacity,
  pedestrianStateAt,
  placeHeights,
  resolveBaseHeights,
  type ElevationSampler,
  type PedestrianPlan,
  type PedestrianState,
} from '@simtj/playback';
import {
  createPedestrianMeshes,
  disposePedestrianMeshes,
  HIP_HEIGHT_M,
  LEG_OFFSET_M,
  roundPedestrianCapacity,
  type PedestrianMeshes,
} from './pedestrian-mesh-factory';
import { LAYER_IDS } from './layer-ids';
import {
  createPlacement,
  headingToRotationZ,
  lngLatToLocal,
  scaleAt,
  type LngLat,
} from './placement';

/** Leg swing amplitude in degrees and torso bob in metres (23.2). */
const LEG_SWING_DEGREES = 28;
const BOB_METERS = 0.03;

export interface PedestrianLayerOptions {
  id: typeof LAYER_IDS.pedestrians;
  /** Study area bounding box centre. */
  origin: LngLat;
  /** The clock time, the speed and nothing else: the layer never calls a clock method. */
  clock: { snapshot(): { timeSeconds: number; speed: number } };
  elevation: () => ElevationSampler | null;
  reducedMotion: () => boolean;
  onError: (e: unknown) => void;
}

export interface PedestrianLayer extends CustomLayerInterface {
  setPlan(plan: PedestrianPlan | null): void;
  setTerrainOn(on: boolean): void;
  /** A seek, scrub or step: Pedestrian_Time becomes the clock time (23.25). */
  onSeek(): void;
  invalidate(): void;
  /** Test hook: the three meshes, once added. */
  meshes(): PedestrianMeshes | null;
  /** Test hook: Pedestrian_Time. */
  time(): number;
  renderer(): WebGLRenderer | null;
}

export function createPedestrianLayer(o: PedestrianLayerOptions): PedestrianLayer {
  const placement = createPlacement(o.origin);
  const originMatrix = new Matrix4().fromArray(placement.originMatrix);
  const mvp = new Matrix4();
  const body = new Matrix4();
  const hip = new Matrix4();
  const swing = new Matrix4();
  const legMatrix = new Matrix4();
  const quat = new Quaternion();
  const position = new Vector3();
  const scale = new Vector3();
  const local = new Float64Array(3);
  const states: PedestrianState[] = [];
  const lastHeights = new Map<string, number>();
  let renderer: WebGLRenderer | null = null;
  let scene: Scene | null = null;
  let camera: Camera | null = null;
  let meshes: PedestrianMeshes | null = null;
  let map: MlMap | null = null;
  let plan: PedestrianPlan | null = null;
  let terrainOn = false;
  let tau = 0;
  let lastClockTime: number | null = null;
  let seekPending = true;
  let dirty = true;
  let planVersion = 0;
  let lastKey = '';
  let opacity = 0;

  const report = (e: unknown): void => {
    try {
      o.onError(e);
    } catch {
      // A throwing error handler must not break the map's render loop.
    }
  };

  function buildMeshes(): void {
    if (scene === null) return;
    if (meshes !== null) {
      scene.remove(meshes.body, meshes.legLeft, meshes.legRight);
      disposePedestrianMeshes(meshes);
      meshes = null;
    }
    if (plan === null || plan.count === 0) return;
    meshes = createPedestrianMeshes(roundPedestrianCapacity(plan.count));
    scene.add(meshes.body, meshes.legLeft, meshes.legRight);
  }

  function update(): void {
    if (meshes === null || plan === null) return;
    const reduced = o.reducedMotion();
    const count = pedestrianStateAt(plan, tau, reduced, states);
    const positions = states.slice(0, count).map((s): LngLat => [s.lon, s.lat]);
    const sampler: ElevationSampler = o.elevation() ?? (() => undefined);
    const placed = placeHeights(sampler, TERRAIN_EXAGGERATION, terrainOn, positions);
    const ids = states.slice(0, count).map((s) => `ped${String(s.index)}`);
    const heights = resolveBaseHeights(placed, ids, lastHeights);
    meshes.body.count = count;
    meshes.legLeft.count = count;
    meshes.legRight.count = count;
    for (let k = 0; k < count; k += 1) {
      const s = states[k] as PedestrianState;
      const lngLat = positions[k] as LngLat;
      lngLatToLocal(placement, lngLat, heights[k] as number, local);
      const sc = scaleAt(placement, lngLat) * s.heightScale;
      const half = headingToRotationZ(s.headingDeg) / 2;
      quat.set(0, 0, Math.sin(half), Math.cos(half));
      const phase = 2 * Math.PI * s.cycle;
      const bob = reduced ? 0 : BOB_METERS * Math.abs(Math.sin(phase));
      position.set(local[0] as number, local[1] as number, (local[2] as number) + bob * sc);
      scale.set(sc, sc, sc);
      body.compose(position, quat, scale);
      meshes.body.setMatrixAt(k, body);
      const angle = reduced ? 0 : (LEG_SWING_DEGREES * Math.PI * Math.sin(phase)) / 180;
      for (const [mesh, side] of [
        [meshes.legLeft, -1],
        [meshes.legRight, 1],
      ] as const) {
        hip.makeTranslation(side * LEG_OFFSET_M, 0, HIP_HEIGHT_M);
        swing.makeRotationX(-side * angle);
        legMatrix.copy(body).multiply(hip).multiply(swing);
        mesh.setMatrixAt(k, legMatrix);
      }
    }
    for (const mesh of [meshes.body, meshes.legLeft, meshes.legRight]) {
      mesh.instanceMatrix.needsUpdate = true;
    }
  }

  const layer: PedestrianLayer = {
    id: o.id,
    type: 'custom',
    renderingMode: '3d',
    onAdd(m: MlMap, gl: WebGL2RenderingContext): void {
      try {
        map = m;
        renderer = new WebGLRenderer({ canvas: m.getCanvas(), context: gl, antialias: true });
        renderer.autoClear = false;
        scene = new Scene();
        scene.add(new HemisphereLight(0xffffff, 0x8a8a8a, 1.6));
        const sun = new DirectionalLight(0xffffff, 1.2);
        sun.position.set(-60, -80, 120);
        scene.add(sun);
        camera = new Camera();
        camera.matrixAutoUpdate = false;
        buildMeshes();
        dirty = true;
      } catch (e) {
        report(e);
      }
    },
    prerender(): void {
      try {
        if (map === null || meshes === null) return;
        const snap = o.clock.snapshot();
        // A seek, scrub or step sets Pedestrian_Time to the clock time; going backwards is a seek too.
        if (seekPending || lastClockTime === null || snap.timeSeconds < lastClockTime) {
          tau = snap.timeSeconds;
          seekPending = false;
        } else {
          tau = advancePedestrianTime(
            tau,
            snap.timeSeconds - lastClockTime,
            snap.speed,
            PEDESTRIAN_MAX_VISUAL_SPEED,
          );
        }
        lastClockTime = snap.timeSeconds;
        opacity = pedestrianOpacity(
          map.getZoom(),
          PEDESTRIAN_FADE_ZOOM_START,
          PEDESTRIAN_FADE_ZOOM_END,
        );
        const visible = opacity > 0;
        for (const mesh of [meshes.body, meshes.legLeft, meshes.legRight]) {
          mesh.visible = visible;
          const material = mesh.material as { opacity: number; depthWrite: boolean };
          material.opacity = opacity;
          material.depthWrite = opacity >= 1;
        }
        // Fully faded: no matrix update and no draw call (23.26).
        if (!visible) return;
        const key = `${String(tau)}|${String(planVersion)}|${String(terrainOn)}|${String(o.reducedMotion())}`;
        if (!dirty && key === lastKey) return;
        lastKey = key;
        dirty = false;
        update();
      } catch (e) {
        report(e);
      }
    },
    render(_gl: WebGL2RenderingContext, args: CustomRenderMethodInput): void {
      if (renderer === null || scene === null || camera === null || meshes === null) return;
      if (opacity <= 0) return;
      try {
        // maplibre-gl v6: `modelViewProjectionMatrix` takes world pixels, not Mercator units, so the
        // figures collapse to a point. `defaultProjectionData.mainMatrix` takes Mercator units, which is
        // what `originMatrix` produces (same fix as the Vehicle_Layer, PR #155).
        mvp.fromArray(args.defaultProjectionData.mainMatrix);
        camera.projectionMatrix.copy(mvp.multiply(originMatrix));
        camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
        renderer.resetState();
        renderer.render(scene, camera);
      } catch (e) {
        report(e);
      }
    },
    onRemove(): void {
      if (meshes !== null) {
        scene?.remove(meshes.body, meshes.legLeft, meshes.legRight);
        disposePedestrianMeshes(meshes);
        meshes = null;
      }
      scene?.clear();
      renderer?.dispose();
      renderer = null;
      scene = null;
      camera = null;
      map = null;
      lastHeights.clear();
    },
    setPlan(next) {
      plan = next;
      planVersion += 1;
      buildMeshes();
      dirty = true;
    },
    setTerrainOn(on) {
      terrainOn = on;
      if (!on) lastHeights.clear();
      dirty = true;
    },
    onSeek() {
      seekPending = true;
      dirty = true;
    },
    invalidate() {
      dirty = true;
    },
    meshes: () => meshes,
    time: () => tau,
    renderer: () => renderer,
  };
  return layer;
}
