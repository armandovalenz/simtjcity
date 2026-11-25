// Pedestrian_Layer (Requirements 23.1 to 23.3, 23.7, 23.13 to 23.15, 23.21, 23.25, 23.26, 25.1 to 25.12).
// A MapLibre custom layer with its OWN Three.js renderer on the map's WebGL2 context (PB-30), following
// the `maplibre-threejs-overlay` skill: `autoClear = false`, `resetState()` before each render,
// instanced meshes, disposal in `onRemove`. It reads only the plan (built from the run ID and the
// roads), the Pedestrian_Time, the zoom, the terrain heights and Reduced_Motion. It imports nothing from
// the Vehicle_Layer, the Telemetry_Layer or the Congestion_Layer and reads no traffic data (23.7, 23.8).
//
// Two ways to draw, chosen by what loaded:
//   models:  the MakeHuman people and the Quaternius dog (ADR-014), skinned from baked bone textures,
//            one InstancedMesh per variant and material primitive, culled to the screen on the CPU.
//   figures: the procedural body-and-legs figures, used only when no model loaded (25.12).
import type { CustomLayerInterface, CustomRenderMethodInput, Map as MlMap } from 'maplibre-gl';
import {
  BufferAttribute,
  BufferGeometry,
  Camera,
  Color,
  DirectionalLight,
  DynamicDrawUsage,
  HemisphereLight,
  InstancedBufferAttribute,
  InstancedMesh,
  LineBasicMaterial,
  LineSegments,
  Matrix4,
  Quaternion,
  Scene,
  Vector3,
  WebGLRenderer,
  type Material,
} from 'three';
import {
  PEDESTRIAN_FADE_ZOOM_END,
  PEDESTRIAN_FADE_ZOOM_START,
  PEDESTRIAN_MAX_VISUAL_SPEED,
  PEDESTRIAN_TINT_SLOTS,
  TERRAIN_EXAGGERATION,
  advancePedestrianTime,
  dogOffsetMeters,
  pedestrianOpacity,
  pedestrianStateAt,
  placeHeights,
  resolveBaseHeights,
  tintHex,
  type ElevationSampler,
  type PedestrianPath,
  type PedestrianPlan,
  type PedestrianState,
  type PedestrianTintSlot,
  type PersonData,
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
import {
  DOG_CLIP,
  DOG_NECK_BONE,
  DOG_STRIDE_METERS,
  PERSON_HAND_BONES,
  loadPeopleLibrary,
  type PeopleLibrary,
} from '../models/people-library';
import type { ModelBytes } from '../models/model-bytes';
import type { SkinnedAsset } from '../models/skinned-asset';

/** Leg swing amplitude in degrees and torso bob in metres of the plain figures (23.2). */
const LEG_SWING_DEGREES = 28;
const BOB_METERS = 0.03;
/** Pixels beyond the canvas edge a figure may stand and still be drawn (its body reaches into view). */
const CULL_MARGIN_PX = 96;
const LEASH_COLOR = 0x3b2a1d;

/** Where the model load stands (25.11, 25.12). `fallback`: nothing loaded, the plain figures are drawn. */
export interface PedestrianModelsState {
  status: 'loading' | 'ready' | 'fallback';
  loaded: number;
  failed: number;
  durationMs: number;
  /** Bytes received while loading, and the bytes expected (`null` when unknown): the overlay's bar (26.4). */
  loadedBytes?: number;
  totalBytes?: number | null;
}

export interface PedestrianDrawStats {
  mode: 'none' | 'models' | 'figures';
  /** People instances drawn in the last update. */
  people: number;
  /** Dog instances drawn in the last update. */
  dogs: number;
  drawCalls: number;
  variantsDrawn: number;
}

export interface PedestrianLayerOptions {
  id: typeof LAYER_IDS.pedestrians;
  /** Study area bounding box centre. */
  origin: LngLat;
  /** The clock time, the speed and nothing else: the layer never calls a clock method. */
  clock: { snapshot(): { timeSeconds: number; speed: number } };
  elevation: () => ElevationSampler | null;
  reducedMotion: () => boolean;
  onError: (e: unknown) => void;
  /** Draw the models of ADR-014 (default true); false keeps the plain figures. */
  useModels?: boolean;
  /** Loads the models of a plan; injected by tests. */
  loadModels?: (
    plan: PedestrianPlan,
    onProgress: (bytes: ModelBytes) => void,
  ) => Promise<PeopleLibrary>;
  onModelsState?: (state: PedestrianModelsState) => void;
  nowMs?: () => number;
}

export interface PedestrianLayer extends CustomLayerInterface {
  setPlan(plan: PedestrianPlan | null): void;
  setTerrainOn(on: boolean): void;
  /** A seek, scrub or step: Pedestrian_Time becomes the clock time (23.25). */
  onSeek(): void;
  invalidate(): void;
  /** Test hook: the three plain-figure meshes, once added (null in models mode). */
  meshes(): PedestrianMeshes | null;
  /** Test hook: what the last update drew. */
  drawStats(): PedestrianDrawStats;
  /** Test hook: instance matrices (16 numbers each) of the people drawn in the last update. */
  personMatrices(): number[][];
  /** Test hook: the layer opacity of the last frame (the zoom fade). */
  opacity(): number;
  modelsState(): PedestrianModelsState;
  /** Test hook: the plan the layer draws. */
  plan(): PedestrianPlan | null;
  /** Test hook: Pedestrian_Time. */
  time(): number;
  renderer(): WebGLRenderer | null;
}

/** One people variant: its meshes share the instance matrix and the animation attribute. */
interface VariantDraw {
  asset: SkinnedAsset;
  person: PersonData | null;
  meshes: InstancedMesh[];
  tintSlots: Array<PedestrianTintSlot | null>;
  matrix: InstancedBufferAttribute;
  anim: InstancedBufferAttribute;
  colours: Array<InstancedBufferAttribute | null>;
  capacity: number;
  used: number;
}

function createVariantDraw(
  asset: SkinnedAsset,
  person: PersonData | null,
  capacity: number,
  tinted: boolean,
): VariantDraw {
  const matrix = new InstancedBufferAttribute(new Float32Array(capacity * 16), 16);
  matrix.setUsage(DynamicDrawUsage);
  const anim = new InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
  anim.setUsage(DynamicDrawUsage);
  const tintSlots: Array<PedestrianTintSlot | null> = [];
  const colours: Array<InstancedBufferAttribute | null> = [];
  const meshes = asset.parts.map((part) => {
    part.geometry.setAttribute('aAnim', anim);
    const mesh = new InstancedMesh(part.geometry, part.material, capacity);
    mesh.instanceMatrix = matrix;
    const slot = (PEDESTRIAN_TINT_SLOTS as readonly string[]).includes(part.slot)
      ? (part.slot as PedestrianTintSlot)
      : null;
    tintSlots.push(tinted ? slot : null);
    if (tinted && slot !== null) {
      const colour = new InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
      colour.setUsage(DynamicDrawUsage);
      mesh.instanceColor = colour;
      colours.push(colour);
    } else colours.push(null);
    mesh.frustumCulled = false;
    mesh.count = 0;
    mesh.visible = false;
    mesh.name = `simtj-pb-ped-${asset.id}-${part.slot}`;
    return mesh;
  });
  return { asset, person, meshes, tintSlots, matrix, anim, colours, capacity, used: 0 };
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
  const tintColours = new Map<string, Color>();
  const useModels = o.useModels ?? true;
  const nowMs = o.nowMs ?? (() => performance.now());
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
  let removed = false;
  let library: PeopleLibrary | null = null;
  let loadingPlanKey = '';
  let draws = new Map<string, VariantDraw>();
  let dogDraw: VariantDraw | null = null;
  let leash: LineSegments | null = null;
  let leashPositions: Float32Array | null = null;
  let stats: PedestrianDrawStats = {
    mode: 'none',
    people: 0,
    dogs: 0,
    drawCalls: 0,
    variantsDrawn: 0,
  };
  let personMatrices: number[][] = [];
  let modelsState: PedestrianModelsState = {
    status: useModels ? 'loading' : 'fallback',
    loaded: 0,
    failed: 0,
    durationMs: 0,
  };

  const report = (e: unknown): void => {
    try {
      o.onError(e);
    } catch {
      // A throwing error handler must not break the map's render loop.
    }
  };

  function setModelsState(next: PedestrianModelsState): void {
    modelsState = next;
    try {
      o.onModelsState?.(next);
    } catch {
      // A throwing observer must not break the map's render loop.
    }
  }

  const allMeshes = (): InstancedMesh[] => [
    ...[...draws.values()].flatMap((d) => d.meshes),
    ...(dogDraw === null ? [] : dogDraw.meshes),
    ...(meshes === null ? [] : [meshes.body, meshes.legLeft, meshes.legRight]),
  ];

  function clearMeshes(): void {
    if (scene === null) return;
    if (meshes !== null) {
      scene.remove(meshes.body, meshes.legLeft, meshes.legRight);
      disposePedestrianMeshes(meshes);
      meshes = null;
    }
    for (const draw of [...draws.values(), ...(dogDraw === null ? [] : [dogDraw])]) {
      for (const mesh of draw.meshes) {
        scene.remove(mesh);
        mesh.dispose();
      }
      // The geometry belongs to the library, but the animation attribute was added by this layer.
      for (const part of draw.asset.parts) part.geometry.deleteAttribute('aAnim');
    }
    draws = new Map();
    dogDraw = null;
    if (leash !== null) {
      scene.remove(leash);
      leash.geometry.dispose();
      (leash.material as Material).dispose();
      leash = null;
      leashPositions = null;
    }
  }

  /** The loaded asset a figure draws with: its own person, else a stable borrowed one (25.12). */
  function assetFor(path: PedestrianPath, lib: PeopleLibrary): SkinnedAsset | null {
    const own = path.appearance === null ? undefined : lib.people.get(path.appearance.personId);
    if (own !== undefined) return own;
    const loaded = [...lib.people.values()];
    return loaded.length === 0 ? null : (loaded[path.index % loaded.length] as SkinnedAsset);
  }

  function buildModelMeshes(): void {
    if (scene === null || plan === null || library === null) return;
    const counts = new Map<string, number>();
    for (const path of plan.paths) {
      const asset = assetFor(path, library);
      if (asset !== null) counts.set(asset.id, (counts.get(asset.id) ?? 0) + 1);
    }
    for (const [id, count] of counts) {
      const asset = library.people.get(id) as SkinnedAsset;
      const person = plan.people.find((p) => p.id === id) ?? null;
      const draw = createVariantDraw(asset, person, roundPedestrianCapacity(count), true);
      draws.set(id, draw);
      for (const mesh of draw.meshes) scene.add(mesh);
    }
    if (library.dog !== null && plan.dogCount > 0) {
      dogDraw = createVariantDraw(library.dog, null, roundPedestrianCapacity(plan.dogCount), false);
      for (const mesh of dogDraw.meshes) scene.add(mesh);
      leashPositions = new Float32Array(plan.dogCount * 6);
      const geometry = new BufferGeometry();
      const attribute = new BufferAttribute(leashPositions, 3);
      attribute.setUsage(DynamicDrawUsage);
      geometry.setAttribute('position', attribute);
      geometry.setDrawRange(0, 0);
      leash = new LineSegments(geometry, new LineBasicMaterial({ color: LEASH_COLOR }));
      leash.frustumCulled = false;
      leash.name = 'simtj-pb-ped-leash';
      scene.add(leash);
    }
  }

  function buildFigureMeshes(): void {
    if (scene === null || plan === null || plan.count === 0) return;
    meshes = createPedestrianMeshes(roundPedestrianCapacity(plan.count));
    scene.add(meshes.body, meshes.legLeft, meshes.legRight);
  }

  function buildMeshes(): void {
    clearMeshes();
    if (plan === null || plan.count === 0) return;
    if (library !== null && library.loadedCount > 0) buildModelMeshes();
    else if (!useModels || modelsState.status === 'fallback') buildFigureMeshes();
  }

  /** Starts the model load for the current plan; the figures appear when it ends, never half-loaded. */
  function startLoad(): void {
    // Nothing to load: say so, so the Loading_Overlay never waits for a load that will not start (26.2).
    if (!useModels || (plan !== null && plan.count === 0)) {
      if (modelsState.status === 'loading') {
        setModelsState({
          status: useModels ? 'ready' : 'fallback',
          loaded: 0,
          failed: 0,
          durationMs: 0,
        });
      } else {
        setModelsState(modelsState);
      }
      return;
    }
    if (plan === null) return;
    const key = plan.people.map((p) => p.id).join(',') + `|${String(plan.dogCount > 0)}`;
    if (library !== null && loadingPlanKey === key) return;
    if (library === null && loadingPlanKey === key) return;
    loadingPlanKey = key;
    library?.dispose();
    library = null;
    const startedAt = nowMs();
    const target = plan;
    setModelsState({ status: 'loading', loaded: 0, failed: 0, durationMs: 0 });
    const load =
      o.loadModels ??
      ((p: PedestrianPlan, onProgress: (bytes: ModelBytes) => void) =>
        loadPeopleLibrary({ subset: p.people, withDog: p.dogCount > 0, onProgress }));
    load(target, (bytes) => {
      if (removed || loadingPlanKey !== key || modelsState.status !== 'loading') return;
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
        if (removed || loadingPlanKey !== key) {
          lib.dispose();
          return;
        }
        library = lib;
        setModelsState({
          status: lib.loadedCount > 0 ? 'ready' : 'fallback',
          loaded: lib.loadedCount,
          failed: lib.failedCount,
          durationMs: Math.round(nowMs() - startedAt),
        });
        buildMeshes();
        dirty = true;
        map?.triggerRepaint();
      },
      () => {
        if (removed || loadingPlanKey !== key) return;
        setModelsState({
          status: 'fallback',
          loaded: 0,
          failed: -1,
          durationMs: Math.round(nowMs() - startedAt),
        });
        buildMeshes();
        dirty = true;
        map?.triggerRepaint();
      },
    );
  }

  function tintColour(hex: string): Color {
    let c = tintColours.get(hex);
    if (c === undefined) {
      c = new Color(hex);
      tintColours.set(hex, c);
    }
    return c;
  }

  const inView = (lngLat: LngLat, width: number, height: number): boolean => {
    if (map === null) return true;
    const p = map.project([lngLat[0], lngLat[1]]);
    return (
      p.x >= -CULL_MARGIN_PX &&
      p.x <= width + CULL_MARGIN_PX &&
      p.y >= -CULL_MARGIN_PX &&
      p.y <= height + CULL_MARGIN_PX
    );
  };

  function updateModels(
    count: number,
    positions: readonly LngLat[],
    heights: ArrayLike<number>,
    reduced: boolean,
  ): void {
    if (plan === null || library === null || map === null) return;
    const canvas = map.getCanvas();
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    for (const d of draws.values()) d.used = 0;
    if (dogDraw !== null) dogDraw.used = 0;
    let leashVertices = 0;
    personMatrices = [];
    const dogAsset = dogDraw?.asset ?? null;
    for (let k = 0; k < count; k += 1) {
      const s = states[k] as PedestrianState;
      const path = plan.paths[k] as PedestrianPath;
      const lngLat = positions[k] as LngLat;
      const asset = assetFor(path, library);
      if (asset === null) continue;
      const draw = draws.get(asset.id);
      if (draw === undefined || draw.used >= draw.capacity) continue;
      if (!inView(lngLat, width, height)) continue;
      lngLatToLocal(placement, lngLat, heights[k] as number, local);
      const sc = scaleAt(placement, lngLat);
      const personScale = sc * s.heightScale;
      const half = headingToRotationZ(s.headingDeg) / 2;
      quat.set(0, 0, Math.sin(half), Math.cos(half));
      position.set(local[0] as number, local[1] as number, local[2]);
      scale.set(personScale, personScale, personScale);
      const i = draw.used;
      draw.used += 1;
      body.compose(position, quat, scale);
      body.toArray(draw.matrix.array, i * 16);
      if (personMatrices.length < 4096) personMatrices.push(body.toArray());
      const clipName = path.appearance?.clip ?? 'Walk';
      const clip = asset.clips.get(clipName) ?? [...asset.clips.values()][0];
      if (clip !== undefined) draw.anim.setXYZ(i, clip.startRow, clip.rows, s.cycle);
      const appearance = path.appearance;
      const person = draw.person;
      if (appearance !== null && person !== null && appearance.personId === person.id) {
        draw.tintSlots.forEach((slot, m) => {
          const attribute = draw.colours[m];
          if (slot === null || attribute === null || attribute === undefined) return;
          const c = tintColour(tintHex(slot, appearance, person));
          attribute.setXYZ(i, c.r, c.g, c.b);
        });
      } else {
        // A borrowed model keeps neutral tints: the figure is a stand-in, not its own person.
        draw.colours.forEach((attribute) => attribute?.setXYZ(i, 0.8, 0.8, 0.8));
      }
      if (
        appearance?.dogWalker === true &&
        dogDraw !== null &&
        dogAsset !== null &&
        leashPositions !== null
      ) {
        if (dogDraw.used >= dogDraw.capacity) continue;
        const [east, north] = dogOffsetMeters(s.headingDeg, path.awaySide, s.forward);
        const dogLocalX = (local[0] as number) + east * sc;
        const dogLocalY = (local[1] as number) + north * sc;
        position.set(dogLocalX, dogLocalY, local[2]);
        scale.set(sc, sc, sc);
        const j = dogDraw.used;
        dogDraw.used += 1;
        body.compose(position, quat, scale);
        body.toArray(dogDraw.matrix.array, j * 16);
        const dogClip = dogAsset.clips.get(DOG_CLIP);
        const dogPhase = reduced ? 0 : (((s.distanceMeters / DOG_STRIDE_METERS) % 1) + 1) % 1;
        if (dogClip !== undefined) dogDraw.anim.setXYZ(j, dogClip.startRow, dogClip.rows, dogPhase);
        // Leash: from the hand on the dog's side to the dog's neck, in the frame of the current pose.
        const clipRow = (c: { startRow: number; rows: number }, phase: number): number =>
          c.startRow + Math.min(c.rows - 1, Math.floor(phase * c.rows));
        const personClip = clip;
        const handName =
          path.awaySide * (s.forward ? 1 : -1) > 0
            ? PERSON_HAND_BONES.right
            : PERSON_HAND_BONES.left;
        const hand = asset.tracked.get(handName);
        const neck = dogAsset.tracked.get(DOG_NECK_BONE);
        if (
          personClip !== undefined &&
          dogClip !== undefined &&
          hand !== undefined &&
          neck !== undefined
        ) {
          const hr = clipRow(personClip, s.cycle) * 3;
          const nr = clipRow(dogClip, dogPhase) * 3;
          const rad = (s.headingDeg * Math.PI) / 180;
          const sin = Math.sin(rad);
          const cos = Math.cos(rad);
          const hs = s.heightScale;
          const hx = (hand[hr] as number) * hs;
          const hy = (hand[hr + 1] as number) * hs;
          const hz = (hand[hr + 2] as number) * hs;
          const nx = neck[nr] as number;
          const ny = neck[nr + 1] as number;
          const nz = neck[nr + 2] as number;
          const base = leashVertices * 3;
          leashPositions[base] = (local[0] as number) + (hx * cos + hy * sin) * sc;
          leashPositions[base + 1] = (local[1] as number) + (-hx * sin + hy * cos) * sc;
          leashPositions[base + 2] = (local[2] as number) + hz * sc;
          leashPositions[base + 3] = dogLocalX + (nx * cos + ny * sin) * sc;
          leashPositions[base + 4] = dogLocalY + (-nx * sin + ny * cos) * sc;
          leashPositions[base + 5] = (local[2] as number) + nz * sc;
          leashVertices += 2;
        }
      }
    }
    let people = 0;
    let dogs = 0;
    let drawCalls = 0;
    let variantsDrawn = 0;
    for (const d of [...draws.values(), ...(dogDraw === null ? [] : [dogDraw])]) {
      d.matrix.needsUpdate = true;
      d.anim.needsUpdate = true;
      for (const c of d.colours) if (c !== null) c.needsUpdate = true;
      for (const mesh of d.meshes) {
        mesh.count = d.used;
        mesh.visible = d.used > 0;
      }
      if (d.used > 0) {
        drawCalls += d.meshes.length;
        if (d === dogDraw) dogs = d.used;
        else {
          people += d.used;
          variantsDrawn += 1;
        }
      }
    }
    if (dogDraw !== null && dogDraw.used > 0) variantsDrawn += 1;
    if (leash !== null) {
      leash.geometry.setDrawRange(0, leashVertices);
      (leash.geometry.getAttribute('position') as BufferAttribute).needsUpdate = true;
      leash.visible = leashVertices > 0;
      if (leashVertices > 0) drawCalls += 1;
    }
    stats = { mode: 'models', people, dogs, drawCalls, variantsDrawn };
  }

  function updateFigures(
    count: number,
    positions: readonly LngLat[],
    heights: ArrayLike<number>,
    reduced: boolean,
  ): void {
    if (meshes === null) return;
    meshes.body.count = count;
    meshes.legLeft.count = count;
    meshes.legRight.count = count;
    personMatrices = [];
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
      if (personMatrices.length < 4096) personMatrices.push(body.toArray());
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
    stats = {
      mode: 'figures',
      people: count,
      dogs: 0,
      drawCalls: count > 0 ? 3 : 0,
      variantsDrawn: 1,
    };
  }

  function update(): void {
    if (plan === null || (meshes === null && draws.size === 0)) return;
    const reduced = o.reducedMotion();
    const count = pedestrianStateAt(plan, tau, reduced, states);
    const positions = states.slice(0, count).map((s): LngLat => [s.lon, s.lat]);
    const sampler: ElevationSampler = o.elevation() ?? (() => undefined);
    const placed = placeHeights(sampler, TERRAIN_EXAGGERATION, terrainOn, positions);
    const ids = states.slice(0, count).map((s) => `ped${String(s.index)}`);
    const heights = resolveBaseHeights(placed, ids, lastHeights);
    if (meshes !== null) updateFigures(count, positions, heights, reduced);
    else updateModels(count, positions, heights, reduced);
  }

  const viewKey = (m: MlMap): string => {
    const c = m.getCenter();
    return `${m.getZoom().toFixed(3)}|${c.lng.toFixed(6)}|${c.lat.toFixed(6)}|${m.getBearing().toFixed(2)}|${m.getPitch().toFixed(2)}`;
  };

  const layer: PedestrianLayer = {
    id: o.id,
    type: 'custom',
    renderingMode: '3d',
    onAdd(m: MlMap, gl: WebGL2RenderingContext): void {
      try {
        removed = false;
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
        startLoad();
        dirty = true;
      } catch (e) {
        report(e);
      }
    },
    prerender(): void {
      try {
        if (map === null) return;
        const hasMeshes = meshes !== null || draws.size > 0;
        if (!hasMeshes) return;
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
        const materials = new Set<Material>();
        for (const mesh of allMeshes()) {
          mesh.visible = visible && (mesh.count > 0 || meshes !== null);
          materials.add(mesh.material as Material);
        }
        if (leash !== null) {
          leash.visible = visible && leash.geometry.drawRange.count > 0;
          materials.add(leash.material as Material);
        }
        for (const material of materials) {
          const m = material as { opacity: number; depthWrite: boolean; transparent: boolean };
          m.opacity = opacity;
          m.transparent = opacity < 1 || meshes !== null;
          m.depthWrite = opacity >= 1;
        }
        // Fully faded: no matrix update and no draw call (23.26).
        if (!visible) return;
        const key = `${String(tau)}|${String(planVersion)}|${String(terrainOn)}|${String(o.reducedMotion())}|${viewKey(map)}`;
        if (!dirty && key === lastKey) return;
        lastKey = key;
        dirty = false;
        update();
      } catch (e) {
        report(e);
      }
    },
    render(_gl: WebGL2RenderingContext, args: CustomRenderMethodInput): void {
      if (renderer === null || scene === null || camera === null) return;
      if (meshes === null && draws.size === 0) return;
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
      removed = true;
      clearMeshes();
      library?.dispose();
      library = null;
      loadingPlanKey = '';
      scene?.clear();
      renderer?.dispose();
      renderer = null;
      scene = null;
      camera = null;
      map = null;
      lastHeights.clear();
      tintColours.clear();
    },
    setPlan(next) {
      plan = next;
      planVersion += 1;
      if (next === null || next.count === 0) {
        clearMeshes();
        stats = { mode: 'none', people: 0, dogs: 0, drawCalls: 0, variantsDrawn: 0 };
      } else {
        startLoad();
        buildMeshes();
      }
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
    drawStats: () => stats,
    personMatrices: () => personMatrices,
    opacity: () => opacity,
    modelsState: () => modelsState,
    plan: () => plan,
    time: () => tau,
    renderer: () => renderer,
  };
  return layer;
}
