// Vehicle_Layer (Requirements 2.4, 2.5, 2.7, 2.8, 2.10, 3.2, 3.3, 11.4, 14.10 to 14.12). A MapLibre
// custom layer that draws the fleet with Three.js in the map's own WebGL2 context, following the
// `maplibre-threejs-overlay` skill: no second canvas, `autoClear = false`, `resetState()` before each
// render, one InstancedMesh per vehicle type, positions read from the Simulation_Clock snapshot and
// never from frame time. The playback loop advances the clock; this layer only reads it.
import type { CustomLayerInterface, CustomRenderMethodInput, Map as MlMap } from 'maplibre-gl';
import {
  DirectionalLight,
  HemisphereLight,
  Camera,
  Matrix4,
  Quaternion,
  Scene,
  Vector3,
  WebGLRenderer,
  type InstancedMesh,
} from 'three';
import {
  createInterpolator,
  groupKeyFor,
  groupVehicles,
  HEADING_SMOOTH_WINDOW_SECONDS,
  placeHeights,
  resolveBaseHeights,
  sampleSmoothedHeadingOfTrack,
  selectShownVehicles,
  TERRAIN_EXAGGERATION,
  VEHICLE_MESH_SPECS,
  type DecodedTrack,
  type ElevationSampler,
  type GroupKey,
  type Interpolator,
  type SimulationClock,
  type TrackWindow,
  type VehicleGroups,
  type VehicleState,
} from '@simtj/playback';
import { createGroupMesh, disposeGroupMesh, roundCapacity } from './mesh-factory';
import {
  createPlacement,
  headingToRotationZ,
  lngLatToLocal,
  offsetToFrontBumper,
  scaleAt,
  type LngLat,
  type Placement,
} from './placement';
import { LAYER_IDS } from './layer-ids';

/** Samples of the smoothed visual heading over `HEADING_SMOOTH_WINDOW_SECONDS` (21.21). */
const HEADING_SMOOTH_SAMPLES = 4;

/**
 * The heading an instance is drawn with (21.21): the circular mean of the Interpolator headings over
 * the preceding window, spread over a corner instead of stepping. Visual only: the raw `headingDeg`
 * stays the source of truth for position, the follow target and the Scene_Summary. With smoothing off,
 * or a track that is not found, it is the raw heading.
 */
export function visualHeading(
  track: DecodedTrack | undefined,
  t: number,
  rawHeadingDeg: number,
  smooth: boolean,
): number {
  if (!smooth || track === undefined) return rawHeadingDeg;
  return (
    sampleSmoothedHeadingOfTrack(track, t, HEADING_SMOOTH_WINDOW_SECONDS, HEADING_SMOOTH_SAMPLES) ??
    rawHeadingDeg
  );
}

export interface FrameStats {
  shownCount: number;
  totalCount: number;
  groups: VehicleGroups;
}

export interface VehicleLayerOptions {
  id: typeof LAYER_IDS.vehicles;
  /** Study area bounding box centre. */
  origin: LngLat;
  clock: Pick<SimulationClock, 'snapshot'>;
  elevation: () => ElevationSampler | null;
  onError: (e: unknown) => void;
  onUnknownTypes: (m: ReadonlyMap<string, number>) => void;
  onFrameStats: (s: FrameStats) => void;
  /** Injected so tests need no wall clock; used only to throttle `onFrameStats`. */
  nowMs?: () => number;
  /** Smoothed visual heading (21.21, P1); on by default, switchable so the benchmark can measure it. */
  smoothHeading?: boolean;
}

export interface VehicleLayer extends CustomLayerInterface {
  setTrackWindow(w: TrackWindow | null): void;
  setShownLimit(n: number | null): void;
  setTerrainOn(on: boolean): void;
  setSmoothHeading(on: boolean): void;
  /** Forces the next prerender to resample (for example when terrain tiles finish loading, 14.12). */
  invalidate(): void;
  /** Test and benchmark hook: the live InstancedMesh per group key. */
  meshes(): ReadonlyMap<GroupKey, InstancedMesh>;
  /** Test hook: three.js renderer, once the layer is added. */
  renderer(): WebGLRenderer | null;
}

const STATS_INTERVAL_MS = 250;

interface Slot {
  mesh: InstancedMesh;
  capacity: number;
}

/** Largest number of concurrently active vehicles per group key in the window. */
function peakConcurrency(w: TrackWindow): Map<GroupKey, number> {
  const events = new Map<GroupKey, Array<[number, number]>>();
  for (const track of w.tracks) {
    const n = track.times.length;
    if (n === 0) continue;
    const key = groupKeyFor(track.vehicleType);
    const list = events.get(key) ?? [];
    list.push([track.times[0] as number, 1], [track.times[n - 1] as number, -1]);
    events.set(key, list);
  }
  const peaks = new Map<GroupKey, number>();
  for (const [key, list] of events) {
    // Starts sort before ends at the same instant: a vehicle is present at both its frame times.
    list.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
    let current = 0;
    let peak = 0;
    for (const [, delta] of list) {
      current += delta;
      if (current > peak) peak = current;
    }
    peaks.set(key, peak);
  }
  return peaks;
}

export function createVehicleLayer(o: VehicleLayerOptions): VehicleLayer {
  const placement: Placement = createPlacement(o.origin);
  const nowMs = o.nowMs ?? (() => performance.now());
  const slots = new Map<GroupKey, Slot>();
  const lastHeights = new Map<string, number>();
  const originMatrix = new Matrix4().fromArray(placement.originMatrix);
  const mvp = new Matrix4();
  const scratchMatrix = new Matrix4();
  const scratchPosition = new Vector3();
  const scratchScale = new Vector3();
  const scratchQuaternion = new Quaternion();
  const scratchLocal = new Float64Array(3);
  const states: VehicleState[] = [];

  let renderer: WebGLRenderer | null = null;
  let scene: Scene | null = null;
  let camera: Camera | null = null;
  let trackWindow: TrackWindow | null = null;
  let interpolator: Interpolator | null = null;
  let shownLimit: number | null = null;
  let terrainOn = false;
  let smoothHeadingOn = o.smoothHeading ?? true;
  let dirty = true;
  let windowVersion = 0;
  let lastKey = '';
  let lastStatsAt = Number.NEGATIVE_INFINITY;

  const report = (e: unknown): void => {
    try {
      o.onError(e);
    } catch {
      // A throwing error handler must not break the map's render loop.
    }
  };

  function syncMeshes(): void {
    if (scene === null) return;
    const peaks = trackWindow === null ? new Map<GroupKey, number>() : peakConcurrency(trackWindow);
    for (const [key, slot] of [...slots]) {
      if (!peaks.has(key)) {
        scene.remove(slot.mesh);
        disposeGroupMesh(slot.mesh);
        slots.delete(key);
      }
    }
    for (const [key, peak] of peaks) {
      const existing = slots.get(key);
      if (existing !== undefined && existing.capacity >= peak) continue;
      if (existing !== undefined) {
        scene.remove(existing.mesh);
        disposeGroupMesh(existing.mesh);
      }
      const capacity = roundCapacity(peak);
      const mesh = createGroupMesh(key, capacity);
      scene.add(mesh);
      slots.set(key, { mesh, capacity });
    }
  }

  function reportUnknownTypes(): void {
    if (trackWindow === null) return;
    const unknown = new Map<string, number>();
    for (const track of trackWindow.tracks) {
      if (groupKeyFor(track.vehicleType) === '__generic') {
        unknown.set(track.vehicleType, (unknown.get(track.vehicleType) ?? 0) + 1);
      }
    }
    if (unknown.size > 0) o.onUnknownTypes(unknown);
  }

  function update(t: number): void {
    states.length = 0;
    if (interpolator === null) {
      for (const slot of slots.values()) slot.mesh.count = 0;
      return;
    }
    const total = interpolator.sample(t, states);
    states.length = total;
    let visible: VehicleState[] = states;
    if (shownLimit !== null && shownLimit < total) {
      const keep = selectShownVehicles(
        states.map((s) => s.vehicleId),
        shownLimit,
      );
      visible = states.filter((s) => keep.has(s.vehicleId));
    }
    const groups = groupVehicles(visible);
    const positions = visible.map((s): LngLat => [s.lon, s.lat]);
    const sampler: ElevationSampler = o.elevation() ?? (() => undefined);
    const placed = placeHeights(sampler, TERRAIN_EXAGGERATION, terrainOn, positions);
    const heights = resolveBaseHeights(
      placed,
      visible.map((s) => s.vehicleId),
      lastHeights,
    );
    for (const key of groups.order) {
      const members = groups.members.get(key) ?? [];
      const slot = slots.get(key);
      if (slot === undefined) continue;
      const count = Math.min(members.length, slot.capacity);
      slot.mesh.count = count;
      for (let k = 0; k < count; k += 1) {
        const index = members[k] as number;
        const state = visible[index] as VehicleState;
        const lngLat = positions[index] as LngLat;
        lngLatToLocal(placement, lngLat, heights[index] as number, scratchLocal);
        const s = scaleAt(placement, lngLat);
        offsetToFrontBumper(
          scratchLocal,
          state.headingDeg,
          VEHICLE_MESH_SPECS[key].lengthMeters * s,
        );
        const half =
          headingToRotationZ(
            visualHeading(
              trackWindow?.tracks[state.trackIndex],
              t,
              state.headingDeg,
              smoothHeadingOn,
            ),
          ) / 2;
        scratchQuaternion.set(0, 0, Math.sin(half), Math.cos(half));
        scratchPosition.set(scratchLocal[0] as number, scratchLocal[1] as number, scratchLocal[2]);
        scratchScale.set(s, s, s);
        slot.mesh.setMatrixAt(
          k,
          scratchMatrix.compose(scratchPosition, scratchQuaternion, scratchScale),
        );
      }
      slot.mesh.instanceMatrix.needsUpdate = true;
    }
    for (const [key, slot] of slots) if (!groups.members.has(key)) slot.mesh.count = 0;
    const now = nowMs();
    if (now - lastStatsAt >= STATS_INTERVAL_MS) {
      lastStatsAt = now;
      o.onFrameStats({ shownCount: visible.length, totalCount: total, groups });
    }
  }

  const layer: VehicleLayer = {
    id: o.id,
    type: 'custom',
    renderingMode: '3d',

    onAdd(map: MlMap, gl: WebGL2RenderingContext): void {
      try {
        renderer = new WebGLRenderer({ canvas: map.getCanvas(), context: gl, antialias: true });
        renderer.autoClear = false;
        scene = new Scene();
        scene.add(new HemisphereLight(0xffffff, 0x8a8a8a, 1.6));
        const sun = new DirectionalLight(0xffffff, 1.4);
        sun.position.set(-60, -80, 120);
        scene.add(sun);
        camera = new Camera();
        camera.matrixAutoUpdate = false;
        syncMeshes();
        dirty = true;
      } catch (e) {
        report(e);
      }
    },

    prerender(): void {
      try {
        const t = o.clock.snapshot().timeSeconds;
        const key = `${String(t)}|${String(windowVersion)}|${String(terrainOn)}|${String(shownLimit)}|${String(smoothHeadingOn)}`;
        if (!dirty && key === lastKey) return;
        lastKey = key;
        dirty = false;
        update(t);
      } catch (e) {
        report(e);
      }
    },

    render(_gl: WebGL2RenderingContext, args: CustomRenderMethodInput): void {
      if (renderer === null || scene === null || camera === null) return;
      try {
        // maplibre-gl v6: `modelViewProjectionMatrix` takes world pixels, not Mercator units, so
        // vehicles collapse to a point and nothing draws. `defaultProjectionData.mainMatrix` is the
        // matrix that takes Mercator units, which is what `originMatrix` produces.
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
      for (const slot of slots.values()) {
        scene?.remove(slot.mesh);
        disposeGroupMesh(slot.mesh);
      }
      slots.clear();
      scene?.clear();
      renderer?.dispose();
      renderer = null;
      scene = null;
      camera = null;
      interpolator = null;
      trackWindow = null;
      lastHeights.clear();
    },

    setTrackWindow(w: TrackWindow | null): void {
      trackWindow = w;
      interpolator = w === null ? null : createInterpolator(w);
      windowVersion += 1;
      syncMeshes();
      reportUnknownTypes();
      dirty = true;
    },

    setShownLimit(n: number | null): void {
      shownLimit = n;
    },

    setTerrainOn(on: boolean): void {
      terrainOn = on;
      // A stale height must not survive a toggle (skill "Common failures").
      if (!on) lastHeights.clear();
      dirty = true;
    },
    setSmoothHeading(on: boolean): void {
      smoothHeadingOn = on;
      dirty = true;
    },
    invalidate(): void {
      dirty = true;
    },

    meshes() {
      return new Map([...slots].map(([key, slot]) => [key, slot.mesh]));
    },

    renderer: () => renderer,
  };
  return layer;
}
