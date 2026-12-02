// Vehicle_Layer (Requirements 2.4, 2.5, 2.7, 2.8, 2.10, 3.2, 3.3, 11.4, 14.10 to 14.12). A MapLibre
// custom layer that draws the fleet with Three.js in the map's own WebGL2 context, following the
// `maplibre-threejs-overlay` skill: no second canvas, `autoClear = false`, `resetState()` before each
// render, one InstancedMesh per vehicle type, positions read from the Simulation_Clock snapshot and
// never from frame time. The playback loop advances the clock; this layer only reads it.
import type { CustomLayerInterface, CustomRenderMethodInput, Map as MlMap } from 'maplibre-gl';
import {
  Camera,
  Color,
  DirectionalLight,
  DynamicDrawUsage,
  HemisphereLight,
  CircleGeometry,
  DoubleSide,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  type Material,
  Mesh,
  MeshBasicMaterial,
  Quaternion,
  RingGeometry,
  Scene,
  Vector3,
  WebGLRenderer,
} from 'three';
import {
  createInterpolator,
  groupKeyFor,
  groupVehicles,
  HEADING_SMOOTH_WINDOW_SECONDS,
  placeHeights,
  resolveBaseHeights,
  brightenRgb,
  HOVER_RING_INNER_RATIO,
  HOVER_RING_OPACITY,
  ringAppearance,
  ringRadiusMeters,
  SELECTION_RING_COLOR,
  SELECTION_RING_INNER_RATIO,
  sampleSmoothedHeadingOfTrack,
  selectShownVehicles,
  TERRAIN_EXAGGERATION,
  VEHICLE_MESH_SPECS,
  vehicleOpacityForZoom,
  bodyColourFor,
  variantIndexFor,
  isModelClass,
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
  loadVehicleModelLibrary,
  type PreparedVehicle,
  type VehicleModelLibrary,
} from '../models/vehicle-model-library';
import type { ModelBytes } from '../models/model-bytes';
import {
  createPlacement,
  headingToRotationZ,
  lngLatToLocal,
  offsetToFrontBumper,
  scaleAt,
  type LngLat,
  type Placement,
} from './placement';
import type { BridgeHeightField } from '../bridges/bridge-match';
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
  /** Vehicles active now that the Road_Guard did not draw (Requirement 30.11). */
  hiddenByRoadGuard: number;
}

/** Where the model load stands (24.11, 24.12). `fallback`: no model loaded, every class is a box. */
export interface ModelsState {
  status: 'loading' | 'ready' | 'fallback';
  loaded: number;
  failed: number;
  durationMs: number;
  /** Bytes received while loading, and the bytes expected (`null` when unknown): the overlay's bar (26.4). */
  loadedBytes?: number;
  totalBytes?: number | null;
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
  /** Draw vehicles from the glTF models of ADR-014 (default true); false keeps the box meshes. */
  useModels?: boolean;
  /** Loads the model library; injected by tests, which force a failure or count the calls. */
  loadModels?: (onProgress: (bytes: ModelBytes) => void) => Promise<VehicleModelLibrary>;
  /** Called on every change of the model load state. */
  onModelsState?: (state: ModelsState) => void;
  /** Reduced_Motion, read on every frame: the selection ring does not pulse (27.6). */
  reducedMotion?: () => boolean;
  /** Bridge decks: lifts a vehicle on a bridge edge to the deck (visual only). */
  bridges?: () => BridgeHeightField;
}

/** The vehicle the user selected, and whether the camera follows it (27.2). */
export interface LayerSelection {
  vehicleId: string;
  following: boolean;
}

export interface VehicleLayer extends CustomLayerInterface {
  setTrackWindow(w: TrackWindow | null): void;
  setShownLimit(n: number | null): void;
  setTerrainOn(on: boolean): void;
  setSmoothHeading(on: boolean): void;
  /** The selection ring under a vehicle; `null` removes it (27.2). */
  setSelection(selection: LayerSelection | null): void;
  /**
   * The vehicle drawn as hovered (Requirement 29.4): a brighter paint where the model has one, and a
   * faint thin ring. `null` clears it. The selected vehicle never shows hover, its ring is stronger.
   */
  setHover(vehicleId: string | null): void;
  /** Test hook: the hover ring's state after the last frame. */
  hoverState(): { id: string | null; visible: boolean; opacity: number; brightened: number };
  /** Test hook: the ring's state after the last frame. */
  ringState(): {
    visible: boolean;
    position: readonly [number, number, number];
    radius: number;
    discVisible: boolean;
    ringOpacity: number;
    discOpacity: number;
  };
  /** Forces the next prerender to resample (for example when terrain tiles finish loading, 14.12). */
  invalidate(): void;
  /** Test and benchmark hook: the live InstancedMeshes per group key (several per model variant). */
  meshes(): ReadonlyMap<GroupKey, readonly InstancedMesh[]>;
  /** Test and benchmark hook: what the last frame drew. */
  drawStats(): DrawStats;
  /** Test hook: the model load state. */
  modelsState(): ModelsState;
  /** Test hook: three.js renderer, once the layer is added. */
  renderer(): WebGLRenderer | null;
}

const STATS_INTERVAL_MS = 250;

export interface DrawStats {
  /** Meshes with at least one instance: the draw calls the last frame issued. */
  drawCalls: number;
  instances: number;
  /** Model variants that drew at least one instance. */
  variantsDrawn: number;
  mode: 'models' | 'boxes' | 'mixed';
}

/** One model variant (or the box): its meshes share one instance matrix and one colour attribute. */
interface Draw {
  meshes: InstancedMesh[];
  matrix: InstancedBufferAttribute;
  colour: InstancedBufferAttribute | null;
  /** The box mesh owns its geometry and material; a model's belong to the library. */
  box: boolean;
  used: number;
}

interface Slot {
  capacity: number;
  draws: Draw[];
}

function createBoxDraw(key: GroupKey, capacity: number): Draw {
  const mesh = createGroupMesh(key, capacity);
  return { meshes: [mesh], matrix: mesh.instanceMatrix, colour: null, box: true, used: 0 };
}

function createModelDraw(prepared: PreparedVehicle, capacity: number): Draw {
  const matrix = new InstancedBufferAttribute(new Float32Array(capacity * 16), 16);
  matrix.setUsage(DynamicDrawUsage);
  const paints = prepared.parts.some((part) => part.paint);
  const colour = paints ? new InstancedBufferAttribute(new Float32Array(capacity * 3), 3) : null;
  colour?.setUsage(DynamicDrawUsage);
  const meshes = prepared.parts.map((part, index) => {
    const mesh = new InstancedMesh(part.geometry, part.material, capacity);
    mesh.instanceMatrix = matrix;
    if (part.paint && colour !== null) mesh.instanceColor = colour;
    mesh.frustumCulled = false;
    mesh.count = 0;
    mesh.visible = false;
    mesh.name = `simtj-pb-${prepared.model.id}-${String(index)}`;
    return mesh;
  });
  return { meshes, matrix, colour, box: false, used: 0 };
}

function disposeDraw(draw: Draw): void {
  for (const mesh of draw.meshes) {
    if (draw.box) disposeGroupMesh(mesh);
    else mesh.dispose();
  }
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
  const paintColours = new Map<string, Color>();
  const useModels = o.useModels ?? true;

  let library: VehicleModelLibrary | null = null;
  let removed = false;
  let modelsState: ModelsState = {
    status: useModels ? 'loading' : 'fallback',
    loaded: 0,
    failed: 0,
    durationMs: 0,
  };
  let stats: DrawStats = { drawCalls: 0, instances: 0, variantsDrawn: 0, mode: 'boxes' };
  let mapRef: MlMap | null = null;
  let renderer: WebGLRenderer | null = null;
  let scene: Scene | null = null;
  let camera: Camera | null = null;
  let trackWindow: TrackWindow | null = null;
  let interpolator: Interpolator | null = null;
  let shownLimit: number | null = null;
  let terrainOn = false;
  let smoothHeadingOn = o.smoothHeading ?? true;
  let dirty = true;
  let selection: LayerSelection | null = null;
  // Ring and inner disc: unit-radius meshes, scaled to the vehicle each frame. Built in onAdd.
  let ring: Mesh | null = null;
  let disc: Mesh | null = null;
  let ringRadiusScene = 0;
  let ringShown = false;
  // Hover (29.4): one id, set by the pick; a faint ring and a brighter paint, no animation.
  let hoverId: string | null = null;
  let hoverRing: Mesh | null = null;
  let hoverShown = false;
  let brightened = 0;
  const hoverColours = new Map<string, Color>();
  let windowVersion = 0;
  let lastKey = '';
  let lastStatsAt = Number.NEGATIVE_INFINITY;
  // Zoom fade: zoomed out the vehicles step back so the congestion flow lines lead.
  let fade = 1;
  // New meshes (a model load, a larger slot) must pick up the current fade.
  let fadeDirty = false;
  const baseLook = new WeakMap<
    Material,
    { opacity: number; transparent: boolean; depthWrite: boolean }
  >();

  const report = (e: unknown): void => {
    try {
      o.onError(e);
    } catch {
      // A throwing error handler must not break the map's render loop.
    }
  };

  function buildSlot(key: GroupKey, peak: number): Slot {
    const capacity = roundCapacity(peak);
    const variants = library?.variants(key) ?? [];
    const draws =
      variants.length > 0
        ? variants.map((v) => createModelDraw(v, capacity))
        : [createBoxDraw(key, capacity)];
    for (const draw of draws) for (const mesh of draw.meshes) scene?.add(mesh);
    fadeDirty = true;
    return { capacity, draws };
  }

  function removeSlot(slot: Slot): void {
    for (const draw of slot.draws) {
      for (const mesh of draw.meshes) scene?.remove(mesh);
      disposeDraw(draw);
    }
  }

  function syncMeshes(rebuildAll = false): void {
    if (scene === null) return;
    const peaks = trackWindow === null ? new Map<GroupKey, number>() : peakConcurrency(trackWindow);
    for (const [key, slot] of [...slots]) {
      if (rebuildAll || !peaks.has(key)) {
        removeSlot(slot);
        slots.delete(key);
      }
    }
    for (const [key, peak] of peaks) {
      const existing = slots.get(key);
      if (existing !== undefined && existing.capacity >= peak) continue;
      if (existing !== undefined) removeSlot(existing);
      slots.set(key, buildSlot(key, peak));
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

  /** Publishes the counts of a frame to the meshes. With `keep` the `used` counters stay as written. */
  function resetDraws(slot: Slot, keep = false): void {
    for (const draw of slot.draws) {
      if (!keep) draw.used = 0;
      for (const mesh of draw.meshes) {
        mesh.count = draw.used;
        mesh.visible = draw.used > 0;
      }
      draw.matrix.needsUpdate = true;
      if (draw.colour !== null) draw.colour.needsUpdate = true;
    }
  }

  function measureDraws(): void {
    let drawCalls = 0;
    let instances = 0;
    let variantsDrawn = 0;
    let models = 0;
    let boxes = 0;
    for (const slot of slots.values()) {
      for (const draw of slot.draws) {
        if (draw.used === 0) continue;
        drawCalls += draw.meshes.length;
        instances += draw.used;
        if (draw.box) boxes += 1;
        else {
          models += 1;
          variantsDrawn += 1;
        }
      }
    }
    stats = {
      drawCalls,
      instances,
      variantsDrawn,
      mode: models > 0 && boxes > 0 ? 'mixed' : models > 0 ? 'models' : 'boxes',
    };
  }

  function setModelsState(next: ModelsState): void {
    modelsState = next;
    try {
      o.onModelsState?.(next);
    } catch {
      // A throwing observer must not break the map's render loop.
    }
  }

  function startModelLoad(): void {
    if (!useModels) {
      setModelsState(modelsState);
      return;
    }
    const startedAt = nowMs();
    setModelsState({ status: 'loading', loaded: 0, failed: 0, durationMs: 0 });
    const load =
      o.loadModels ??
      ((onProgress: (bytes: ModelBytes) => void) => loadVehicleModelLibrary({ onProgress }));
    load((bytes) => {
      if (removed || modelsState.status !== 'loading') return;
      setModelsState({
        status: 'loading',
        loaded: 0,
        failed: 0,
        durationMs: 0,
        loadedBytes: bytes.loadedBytes,
        totalBytes: bytes.totalBytes,
      });
    }).then(
      (lib) => {
        if (removed) {
          lib.dispose();
          return;
        }
        library = lib;
        syncMeshes(true);
        dirty = true;
        setModelsState({
          status: lib.loadedCount > 0 ? 'ready' : 'fallback',
          loaded: lib.loadedCount,
          failed: lib.failedCount,
          durationMs: Math.round(nowMs() - startedAt),
        });
        mapRef?.triggerRepaint();
      },
      () => {
        // A rejected load keeps the boxes; the cause is not logged, only the state (24.12).
        if (removed) return;
        setModelsState({
          status: 'fallback',
          loaded: 0,
          failed: -1,
          durationMs: Math.round(nowMs() - startedAt),
        });
      },
    );
  }

  function update(t: number): void {
    states.length = 0;
    ringShown = false;
    hoverShown = false;
    brightened = 0;
    if (interpolator === null) {
      for (const slot of slots.values()) resetDraws(slot);
      measureDraws();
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
    const bridges = o.bridges?.() ?? null;
    const heights = resolveBaseHeights(
      placed,
      visible.map((s) => s.vehicleId),
      lastHeights,
    );
    for (const slot of slots.values()) for (const draw of slot.draws) draw.used = 0;
    ringShown = false;
    for (const key of groups.order) {
      const members = groups.members.get(key) ?? [];
      const slot = slots.get(key);
      if (slot === undefined) continue;
      const lengthMeters = VEHICLE_MESH_SPECS[key].lengthMeters;
      const modelClass = isModelClass(key) ? key : null;
      const lastDraw = slot.draws.length;
      for (const index of members) {
        const state = visible[index] as VehicleState;
        // A variant is a function of the vehicle ID only, so a vehicle keeps its model over its life (24.6).
        const draw = slot.draws[variantIndexFor(state.vehicleId, lastDraw)] as Draw;
        if (draw.used >= slot.capacity) continue;
        const k = draw.used;
        draw.used += 1;
        const lngLat = positions[index] as LngLat;
        const base = heights[index] as number;
        const z = bridges === null ? base : bridges.zAt(lngLat, state.headingDeg, base);
        lngLatToLocal(placement, lngLat, z, scratchLocal);
        const s = scaleAt(placement, lngLat);
        offsetToFrontBumper(scratchLocal, state.headingDeg, lengthMeters * s);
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
        const hovered =
          hoverId !== null &&
          state.vehicleId === hoverId &&
          state.vehicleId !== selection?.vehicleId;
        if (hovered) placeHoverRing(scratchLocal, s, lengthMeters);
        if (selection !== null && state.vehicleId === selection.vehicleId) {
          placeRing(
            scratchLocal[0] as number,
            scratchLocal[1] as number,
            scratchLocal[2] as number,
            s,
            lengthMeters,
          );
        }
        scratchMatrix
          .compose(scratchPosition, scratchQuaternion, scratchScale)
          .toArray(draw.matrix.array, k * 16);
        if (draw.colour !== null && modelClass !== null) {
          const hex = bodyColourFor(state.vehicleId, modelClass);
          if (hex !== null) {
            let colour = paintColours.get(hex);
            if (colour === undefined) {
              colour = new Color(hex);
              paintColours.set(hex, colour);
            }
            if (hovered) {
              let lit = hoverColours.get(hex);
              if (lit === undefined) {
                const [r, g, b] = brightenRgb([colour.r, colour.g, colour.b]);
                lit = new Color(r, g, b);
                hoverColours.set(hex, lit);
              }
              colour = lit;
              brightened += 1;
            }
            draw.colour.setXYZ(k, colour.r, colour.g, colour.b);
          }
        }
      }
    }
    for (const slot of slots.values()) resetDraws(slot, true);
    measureDraws();
    const now = nowMs();
    if (now - lastStatsAt >= STATS_INTERVAL_MS) {
      lastStatsAt = now;
      o.onFrameStats({
        shownCount: visible.length,
        totalCount: total,
        groups,
        hiddenByRoadGuard: interpolator.hiddenByRoadGuard(),
      });
    }
  }

  function buildRing(): void {
    const material = (opacity: number): MeshBasicMaterial =>
      new MeshBasicMaterial({
        color: SELECTION_RING_COLOR,
        transparent: true,
        opacity,
        depthWrite: false,
        side: DoubleSide,
        // Lifted off the road surface so it does not z-fight with the ground.
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      });
    ring = new Mesh(new RingGeometry(SELECTION_RING_INNER_RATIO, 1, 48), material(0));
    disc = new Mesh(new CircleGeometry(SELECTION_RING_INNER_RATIO, 48), material(0));
    // The hover ring reuses the ring look: thinner and fainter, lifted just under the selection ring.
    hoverRing = new Mesh(
      new RingGeometry(HOVER_RING_INNER_RATIO, 1, 48),
      material(HOVER_RING_OPACITY),
    );
    for (const m of [ring, disc, hoverRing]) {
      m.visible = false;
      m.frustumCulled = false;
      m.renderOrder = 2;
      m.name = m === hoverRing ? 'simtj-pb-hover' : 'simtj-pb-selection';
      scene?.add(m);
    }
  }

  function disposeRing(): void {
    for (const m of [ring, disc, hoverRing]) {
      if (m === null) continue;
      scene?.remove(m);
      m.geometry.dispose();
      (m.material as MeshBasicMaterial).dispose();
    }
    ring = null;
    disc = null;
    hoverRing = null;
  }

  /** Places the ring under the selected vehicle in the same update as its instance (27.2). */
  function placeRing(x: number, y: number, z: number, s: number, lengthMeters: number): void {
    if (ring === null || disc === null) return;
    ringRadiusScene = ringRadiusMeters(lengthMeters) * s;
    // The vehicle's centre on the ground, a hair above it.
    const lift = 0.05 * s;
    for (const m of [ring, disc]) m.position.set(x, y, z + lift);
    ringShown = true;
  }

  /** Places the hover ring under the hovered vehicle, in the same update as its instance. */
  function placeHoverRing(local: Float64Array, s: number, lengthMeters: number): void {
    if (hoverRing === null) return;
    hoverRing.position.set(local[0] as number, local[1] as number, (local[2] as number) + 0.04 * s);
    hoverRing.scale.setScalar(ringRadiusMeters(lengthMeters) * s);
    hoverShown = true;
  }
  /**
   * Multiplies every vehicle material's own opacity by `vehicleOpacityForZoom`. A material's look
   * at first sight is kept, so a glass part stays as transparent as its model made it, and the
   * close-up look is restored exactly. The selection and hover rings are not faded.
   */
  function applyFade(next: number): void {
    if (next === fade && !fadeDirty) return;
    fadeDirty = false;
    const materials = new Set<Material>();
    for (const slot of slots.values()) {
      for (const draw of slot.draws) {
        for (const mesh of draw.meshes) {
          const m = mesh.material;
          if (Array.isArray(m)) for (const x of m) materials.add(x);
          else materials.add(m);
        }
      }
    }
    for (const m of materials) {
      let base = baseLook.get(m);
      if (base === undefined) {
        base = { opacity: m.opacity, transparent: m.transparent, depthWrite: m.depthWrite };
        baseLook.set(m, base);
      }
      const faded = next < 1;
      const transparent = base.transparent || faded;
      // Switching `transparent` changes the shader program (three's OPAQUE define).
      if (m.transparent !== transparent) m.needsUpdate = true;
      m.transparent = transparent;
      m.opacity = base.opacity * next;
      m.depthWrite = base.depthWrite && !faded;
    }
    fade = next;
  }

  /** Pulse, opacity and scale for this frame: wall time, not simulation time, and none when reduced. */
  function styleRing(): void {
    if (hoverRing !== null) hoverRing.visible = hoverShown;
    if (ring === null || disc === null) return;
    const on = selection !== null && ringShown;
    ring.visible = on;
    disc.visible = on && selection?.following === true;
    if (!on) return;
    const look = ringAppearance(
      selection?.following === true,
      nowMs() / 1000,
      o.reducedMotion?.() === true,
    );
    ring.scale.setScalar(ringRadiusScene * look.scale);
    disc.scale.setScalar(ringRadiusScene * look.scale);
    (ring.material as MeshBasicMaterial).opacity = look.ringOpacity;
    (disc.material as MeshBasicMaterial).opacity = look.discOpacity;
  }

  const layer: VehicleLayer = {
    id: o.id,
    type: 'custom',
    renderingMode: '3d',

    onAdd(map: MlMap, gl: WebGL2RenderingContext): void {
      mapRef = map;
      removed = false;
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
        buildRing();
        syncMeshes();
        dirty = true;
      } catch (e) {
        report(e);
      }
      startModelLoad();
    },

    prerender(): void {
      try {
        const t = o.clock.snapshot().timeSeconds;
        const key = `${String(t)}|${String(windowVersion)}|${String(terrainOn)}|${String(shownLimit)}|${String(smoothHeadingOn)}|${String(o.bridges?.().version ?? 0)}`;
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
        // No zoom (a host without `getZoom`) means the close-up look: fully opaque.
        const zoom = typeof mapRef?.getZoom === 'function' ? mapRef.getZoom() : Number.NaN;
        applyFade(vehicleOpacityForZoom(zoom));
        styleRing();
        renderer.resetState();
        renderer.render(scene, camera);
      } catch (e) {
        report(e);
      }
    },

    onRemove(): void {
      removed = true;
      for (const slot of slots.values()) removeSlot(slot);
      slots.clear();
      disposeRing();
      library?.dispose();
      library = null;
      mapRef = null;
      paintColours.clear();
      hoverColours.clear();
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
    setHover(next: string | null): void {
      if (next === hoverId) return;
      hoverId = next;
      dirty = true;
      mapRef?.triggerRepaint();
    },
    hoverState() {
      return {
        id: hoverId,
        visible: hoverRing?.visible === true,
        opacity: (hoverRing?.material as MeshBasicMaterial | undefined)?.opacity ?? 0,
        brightened,
      };
    },
    setSelection(next: LayerSelection | null): void {
      selection = next;
      if (next === null) ringShown = false;
      // The ring moves with the instance in `update`: resample now, and repaint.
      dirty = true;
      mapRef?.triggerRepaint();
    },
    ringState() {
      return {
        visible: ring?.visible === true,
        position: [ring?.position.x ?? 0, ring?.position.y ?? 0, ring?.position.z ?? 0] as const,
        radius: ring?.scale.x ?? 0,
        discVisible: disc?.visible === true,
        ringOpacity: (ring?.material as MeshBasicMaterial | undefined)?.opacity ?? 0,
        discOpacity: (disc?.material as MeshBasicMaterial | undefined)?.opacity ?? 0,
      };
    },

    meshes() {
      return new Map([...slots].map(([key, slot]) => [key, slot.draws.flatMap((d) => d.meshes)]));
    },
    drawStats: () => stats,
    modelsState: () => modelsState,

    renderer: () => renderer,
  };
  return layer;
}
