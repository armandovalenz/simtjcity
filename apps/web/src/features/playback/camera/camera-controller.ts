// Camera_Controller (Requirements 21.1 to 21.15, 21.17 to 21.22, 22.1 to 22.12, 22.17 to 22.22).
// The only module that moves the MapLibre camera. It reads the clock through `snapshot()` only
// (21.15), never writes an instance matrix or the Label_Bar slot, and starts `follow` and `focus`
// only from a user action (22.12). Every camera change goes through the one private `apply`, so
// Reduced_Motion (21.9) and the limits (21.2, 21.3) hold for every path.
import type { BboxWgs84 } from '@simtj/contracts';
import {
  CAMERA_EASE_DURATION_MS,
  CAMERA_MAX_DT_SECONDS,
  CAMERA_PITCH_MAX_DEGREES,
  CAMERA_PITCH_MIN_DEGREES,
  DEFAULT_FOLLOW_PARAMS,
  FOCUS_GLIDE_DURATION_MS,
  FOLLOW_PITCH_DEGREES,
  FOLLOW_REDUCED_MIN_INTERVAL_MS,
  INITIAL_CAMERA_MODE,
  NEAREST_EDGE_MAX_METERS,
  NO_SELECTION,
  PRESET_OVERVIEW_PITCH_DEGREES,
  PRESET_STREET_PITCH_DEGREES,
  PRESET_STREET_ZOOM,
  applyCameraOp,
  clampView,
  createEdgeIndex,
  followEntryZoom,
  groupKeyFor,
  initialFollowState,
  interpolateSpeeds,
  isSelectableVehicleType,
  pickBusiestArea,
  rankFocusTargets,
  reasonKey,
  reduceCameraMode,
  reduceSelection,
  selectionCardState,
  shouldOfferResume,
  stepFollow,
  syncSelection,
  type CameraModeEvent,
  type CameraModeState,
  type CameraOp,
  type CameraView,
  type ClockSnapshot,
  type EdgeIndex,
  type EdgeMetricRow,
  type FocusRanking,
  type GroupKey,
  type FocusReasonKey,
  type FocusTarget,
  type FollowState,
  type RigLimits,
  type RoadEdge,
  type SelectionCardState,
  type SelectionState,
  type TrackWindow,
  type VehicleState,
} from '@simtj/playback';
import type { PlaybackKey } from '../playback-key';

type LngLat = readonly [number, number];

/** The part of the MapLibre map the controller uses; a spy in tests (21.9). */
export interface CameraMapPort {
  jumpTo(o: { center?: LngLat; zoom?: number; bearing?: number; pitch?: number }): void;
  easeTo(o: {
    center?: LngLat;
    zoom?: number;
    bearing?: number;
    pitch?: number;
    duration: number;
  }): void;
  panBy(offset: readonly [number, number], o: { animate: boolean }): void;
  getCenter(): { lng: number; lat: number };
  getZoom(): number;
  getBearing(): number;
  getPitch(): number;
  project(p: LngLat): { x: number; y: number };
  cameraForBounds(
    b: BboxWgs84,
    o: { bearing: number; pitch: number },
  ): { center: LngLat; zoom: number } | undefined;
  setMinPitch: (n: number) => void;
  setMaxPitch: (n: number) => void;
  /** `moveend` is the only event the controller itself listens for. */
  on(type: 'moveend', fn: () => void): void;
  off(type: 'moveend', fn: () => void): void;
}

export type AnnounceValues = Readonly<Record<string, string>>;
/**
 * What the controller tells the view about a selection that is not a camera announcement (27.14).
 * Follow started, switched, stopped and lost keep going through `announce`; these are the rest.
 */
export type SelectionNotice =
  | { kind: 'notSelectable'; vehicleKey: GroupKey }
  | { kind: 'selected'; vehicleKey: GroupKey; vehicleId: string }
  | { kind: 'vehicleBack'; vehicleKey: GroupKey; vehicleId: string };

export interface CameraControllerDeps {
  map: CameraMapPort;
  /** Read only: the controller has no other clock method in its type (21.15). */
  clock: { snapshot(): ClockSnapshot };
  interpolator: { sample(t: number, out: VehicleState[]): number };
  /** The decoded track window, for speeds (22.15). */
  window: () => TrackWindow | null;
  limits: () => RigLimits;
  viewport: () => { w: number; h: number };
  reducedMotion: () => boolean;
  nowMs: () => number;
  /** Shared_View_State write (extends 1.5). */
  writeView: (v: CameraView) => void;
  /** Called once per user action with a catalog key; the caller resolves and announces it. */
  announce: (key: PlaybackKey, values?: AnnounceValues) => void;
  /** Selection notices that are not camera announcements; optional so a host may ignore them. */
  notify?: (n: SelectionNotice) => void;
  setSelectedFeature: (f: { kind: 'edge'; id: string } | null) => void;
  edgeMetrics: () => readonly EdgeMetricRow[] | null;
  roads: () => readonly RoadEdge[];
  /** Ground height in metres at a position when terrain is on, else 0. */
  groundHeight?: (p: LngLat) => number;
}

/** The road under a selected vehicle (27.8): the nearest edge within the maximum, else off-network. */
export type SelectedRoad =
  | { kind: 'edge'; id: string; name: string | null; distanceMeters: number }
  | { kind: 'offNetwork' }
  | { kind: 'unavailable' };

/** What the selection card shows about the selected vehicle (27.7). */
export interface SelectedVehicleInfo {
  vehicleId: string;
  vehicleKey: GroupKey;
  vehicleType: string;
  cardState: SelectionCardState;
  /** Last known position; the vehicle's current one while it is present. */
  speedMps: number;
  position: LngLat | null;
  headingDeg: number | null;
  road: SelectedRoad | null;
  /** True when the vehicle is followed. */
  following: boolean;
}

/** What the Focus_Panel shows after "Show busiest area" (22.20). */
export interface FocusReason {
  target: FocusTarget;
  key: FocusReasonKey;
}

export interface CameraController {
  perform(op: CameraOp): void;
  applyPreset(p: 'overview' | 'streetLevel' | 'topDown'): void;
  centerOn(point: LngLat): void;
  startFollowNearest(): void;
  startFollow: (vehicleId: string) => void;
  /**
   * A click on a vehicle (27.1 to 27.3): selects an eligible vehicle without following it, or, while
   * following, switches the follow target with the usual glide. A vehicle that is not a car or a
   * motorcycle only produces a `notSelectable` notice. Never touches the clock.
   */
  selectVehicle: (vehicleId: string) => void;
  /** Close and Escape (27.4): ends a follow, then clears the selection. */
  clearSelection(): void;
  /** One-shot glide to the selected vehicle without following it (27.9). */
  focusSelected(): void;
  selection(): SelectionState;
  /** The selected vehicle's live values, or `null` with nothing selected. Cheap enough for 4 Hz. */
  selectedInfo(): SelectedVehicleInfo | null;
  /** The selected vehicle's current position and heading, for the card anchor; `null` if absent. */
  selectedPosition(): { position: LngLat; headingDeg: number; vehicleType: string } | null;
  stopFollow(): void;
  resumeFollow(): void;
  showBusiestArea(): void;
  /** Pointer orbit: horizontal pixels change the bearing, vertical pixels the pitch (21.17). */
  orbitBy(dxPx: number, dyPx: number): void;
  /** Pointer pan by a pixel offset (21.17). */
  panByPixels(dxPx: number, dyPx: number): void;
  /** A pointer drag started while following (22.8). */
  notifyDragStart(): void;
  onSeek(): void;
  /** True while a follow still needs frames (the camera has not converged on the target). */
  needsFrame(): boolean;
  onFrame(wallDtSeconds: number, speedMultiplier: number): void;
  state: () => CameraModeState;
  reason: () => FocusReason | null;
  /** The followed vehicle's class key and current speed, for the Scene_Summary (21.8). */
  followInfo(): { vehicleKey: GroupKey; speedMps: number } | null;
  /** True when at least one vehicle is visible at the clock time. */
  hasVisibleVehicle(): boolean;
  /** True when "Show busiest area" has a target at the clock time. */
  canShowBusiest(): boolean;
  /** Recomputes the cached ranking (on open, seek, step, pause, and at most once a second). */
  refreshRanking(): void;
  subscribe: (fn: () => void) => () => void;
  /** Changes whenever the state, the reason or the ranking changed (for `useSyncExternalStore`). */
  version: () => number;
  dispose(): void;
}

/** Extra wall time past an ease's duration before the controller stops waiting for `moveend`. */
const EASE_END_GRACE_MS = 2000;
const EAST_METERS_PER_DEG_LAT = 111_320;

function planeDistance(a: LngLat, b: LngLat): number {
  const mLon = EAST_METERS_PER_DEG_LAT * Math.cos((b[1] * Math.PI) / 180);
  return Math.hypot((a[0] - b[0]) * mLon, (a[1] - b[1]) * EAST_METERS_PER_DEG_LAT);
}

export function createCameraController(deps: CameraControllerDeps): CameraController {
  const { map } = deps;
  let mode: CameraModeState = INITIAL_CAMERA_MODE;
  let follow: FollowState = initialFollowState();
  let reason: FocusReason | null = null;
  let lastReducedRecenterAt: number | null = null;
  let converged = false;
  /**
   * While an `easeTo` runs, per-frame follow steps wait: a `jumpTo` would cancel the ease and
   * freeze pitch and zoom at their mid-ease values. The ease is over when the map fires `moveend`
   * (`easeActive` clears); `easeUntilMs` is only a safety deadline, longer than the ease, for an
   * ease that never reports its end. Wall time alone is not enough: the map eases on its own frame
   * callback, so the controller's frame can pass the nominal end before the map's last ease frame.
   */
  let easeActive = false;
  let easeUntilMs = 0;
  let resetAfterEase = false;
  let disposed = false;
  let selection: SelectionState = NO_SELECTION;
  let selectedType: string | null = null;
  const listeners = new Set<() => void>();
  const scratch: VehicleState[] = [];
  let version = 0;
  const notify = (): void => {
    version += 1;
    for (const fn of [...listeners]) fn();
  };
  const dispatch = (e: CameraModeEvent): void => {
    const next = reduceCameraMode(mode, e);
    if (next === mode) return;
    mode = next;
    if (mode.mode !== 'focus') reason = null;
    // Following implies selected (27.5); the reverse never holds.
    selection = syncSelection(selection, mode);
    notify();
  };
  const dispatchSelection = (e: Parameters<typeof reduceSelection>[1]): void => {
    const next = reduceSelection(selection, e);
    if (next === selection) return;
    selection = next;
    if (selection.vehicleId === null) selectedType = null;
    notify();
  };

  const currentView = (): CameraView => {
    const c = map.getCenter();
    return {
      center: [c.lng, c.lat],
      zoom: map.getZoom(),
      bearing: map.getBearing(),
      pitch: map.getPitch(),
    };
  };
  const limitsNow = (): RigLimits => {
    const l = deps.limits();
    return {
      ...l,
      pitchMin: Math.max(l.pitchMin, CAMERA_PITCH_MIN_DEGREES),
      pitchMax: Math.min(l.pitchMax, CAMERA_PITCH_MAX_DEGREES),
    };
  };

  /** The only code that moves the map camera (21.9). */
  function apply(
    change: { view: CameraView } | { panBy: readonly [number, number] },
    o: { animated: boolean; durationMs?: number },
  ): void {
    const reduced = deps.reducedMotion();
    if ('panBy' in change) {
      map.panBy(change.panBy, { animate: false });
      return;
    }
    const v = change.view;
    const target = { center: v.center, zoom: v.zoom, bearing: v.bearing, pitch: v.pitch };
    if (reduced || !o.animated) {
      map.jumpTo(target);
      return;
    }
    const duration = Math.min(o.durationMs ?? CAMERA_EASE_DURATION_MS, FOCUS_GLIDE_DURATION_MS);
    map.easeTo({ ...target, duration });
    // After the call: starting an ease stops a running one, which fires its `moveend` synchronously.
    easeActive = true;
    easeUntilMs = deps.nowMs() + duration + EASE_END_GRACE_MS;
  }

  const nowStates = (): VehicleState[] => {
    const t = deps.clock.snapshot().timeSeconds;
    const n = deps.interpolator.sample(t, scratch);
    // Copy: `scratch` objects are reused by the interpolator on the next call.
    return scratch.slice(0, n).map((s) => ({ ...s }));
  };
  /** One vehicle at the clock time; the sample is cached per clock time and track window. */
  let oneCache: {
    t: number;
    w: TrackWindow | null;
    id: string;
    v: VehicleState | undefined;
  } | null = null;
  const findVehicle = (id: string): VehicleState | undefined => {
    const t = deps.clock.snapshot().timeSeconds;
    const w = deps.window();
    if (oneCache !== null && oneCache.t === t && oneCache.w === w && oneCache.id === id) {
      return oneCache.v === undefined ? undefined : { ...oneCache.v };
    }
    const n = deps.interpolator.sample(t, scratch);
    let found: VehicleState | undefined;
    for (let i = 0; i < n; i += 1) {
      const s = scratch[i] as VehicleState;
      if (s.vehicleId === id) {
        found = { ...s };
        break;
      }
    }
    oneCache = { t, w, id, v: found };
    return found === undefined ? undefined : { ...found };
  };
  let edgeIndex: { roads: readonly RoadEdge[]; index: EdgeIndex } | null = null;
  const edgeIndexNow = (): EdgeIndex => {
    const roads = deps.roads();
    if (edgeIndex === null || edgeIndex.roads !== roads) {
      edgeIndex = { roads, index: createEdgeIndex(roads) };
    }
    return edgeIndex.index;
  };

  const vehicleLabelKey = (s: VehicleState): GroupKey => groupKeyFor(s.vehicleType);

  const targetOf = (s: VehicleState, speedMps: number) => ({
    position: [s.lon, s.lat] as LngLat,
    headingDeg: s.headingDeg,
    speedMps,
    groundHeightM: deps.groundHeight?.([s.lon, s.lat]) ?? 0,
  });
  const speedOf = (id: string): number => {
    const w = deps.window();
    if (w === null) return 0;
    return interpolateSpeeds(w, deps.clock.snapshot().timeSeconds).get(id) ?? 0;
  };

  function resetFollow(): void {
    converged = false;
    follow = initialFollowState();
    lastReducedRecenterAt = null;
  }

  function beginFollow(s: VehicleState): void {
    // Switching the target of a running follow keeps the user's zoom and pitch (27.3); starting one
    // glides to the three-quarter view behind the vehicle (27.12): bearing = heading, follow pitch,
    // and a closer zoom only when the view was wide.
    const switching = mode.mode === 'follow';
    const view = clampView(
      {
        center: [s.lon, s.lat],
        zoom: switching ? map.getZoom() : followEntryZoom(map.getZoom()),
        bearing: s.headingDeg,
        pitch: switching ? map.getPitch() : FOLLOW_PITCH_DEGREES,
      },
      limitsNow(),
    );
    resetFollow();
    const step = stepFollow(
      follow,
      targetOf(s, speedOf(s.vehicleId)),
      0,
      deps.clock.snapshot().speed,
      DEFAULT_FOLLOW_PARAMS,
      limitsNow(),
      deps.reducedMotion(),
    );
    follow = step.state;
    reason = null;
    dispatch({ type: 'followStart', vehicleId: s.vehicleId });
    apply({ view: { ...view, center: step.center, bearing: step.bearing } }, { animated: true });
    selectedType = s.vehicleType;
    deps.announce('playback.announce.camera.followStarted', {
      vehicleKey: vehicleLabelKey(s),
      vehicleId: s.vehicleId,
      ...(switching ? { switched: 'true' } : {}),
    });
  }
  /** Updates presence of the selected vehicle; tells the view when a followed one is back (27.13). */
  function refreshPresence(): void {
    if (selection.vehicleId === null) return;
    const present = findVehicle(selection.vehicleId) !== undefined;
    dispatchSelection({ type: 'presence', present, following: mode.mode === 'follow' });
    if (shouldOfferResume(selection)) {
      const id = selection.vehicleId;
      dispatchSelection({ type: 'returnAcknowledged' });
      deps.notify?.({
        kind: 'vehicleBack',
        vehicleKey: groupKeyFor(selectedType ?? ''),
        vehicleId: id,
      });
    }
  }

  const ranking = (() => {
    let cached: FocusRanking | null = null;
    return {
      compute(): FocusRanking {
        const t = deps.clock.snapshot().timeSeconds;
        const w = deps.window();
        const vehicles = nowStates();
        const speeds = w === null ? new Map<string, number>() : interpolateSpeeds(w, t);
        cached = rankFocusTargets({
          edgeMetrics: deps.edgeMetrics(),
          roads: deps.roads(),
          vehicles,
          speeds,
        });
        return cached;
      },
      cached: (): FocusRanking | null => cached,
      invalidate: (): void => {
        cached = null;
      },
    };
  })();

  const onMoveEnd = (): void => {
    if (disposed) return;
    easeActive = false;
    const view = currentView();
    const clamped = clampView(view, limitsNow());
    const off =
      Math.abs(clamped.center[0] - view.center[0]) > 1e-12 ||
      Math.abs(clamped.center[1] - view.center[1]) > 1e-12;
    if (off) {
      // A pointer pan left the study area: bring it back (21.3). The next moveend writes it.
      apply({ view: clamped }, { animated: true });
      return;
    }
    deps.writeView(view);
  };
  map.setMinPitch(CAMERA_PITCH_MIN_DEGREES);
  map.setMaxPitch(CAMERA_PITCH_MAX_DEGREES);
  map.on('moveend', onMoveEnd);

  const controller: CameraController = {
    perform(op) {
      const before = currentView();
      const next = applyCameraOp(before, op, limitsNow(), deps.viewport());
      if (op.kind === 'pan') dispatch({ type: 'userPan' });
      else dispatch({ type: op.kind === 'reset' ? 'reset' : 'userMoved' });
      if (mode.mode === 'follow' && op.kind === 'rotate' && follow.bearing !== null) {
        // The user's bearing is the new value the follow eases from (22.7).
        follow = { ...follow, bearing: next.bearing };
      }
      if (op.kind === 'pan' || mode.mode !== 'follow') resetFollow();
      apply({ view: next }, { animated: true });
      if (op.kind === 'reset') deps.announce('playback.announce.camera.reset');
    },

    applyPreset(p) {
      const l = limitsNow();
      const cur = currentView();
      let view: CameraView;
      if (p === 'overview') {
        const fit = map.cameraForBounds(l.bounds, {
          bearing: 0,
          pitch: PRESET_OVERVIEW_PITCH_DEGREES,
        });
        view = {
          center: fit?.center ?? cur.center,
          zoom: fit?.zoom ?? cur.zoom,
          bearing: 0,
          pitch: PRESET_OVERVIEW_PITCH_DEGREES,
        };
      } else if (p === 'streetLevel') {
        view = { ...cur, pitch: PRESET_STREET_PITCH_DEGREES, zoom: PRESET_STREET_ZOOM };
      } else {
        view = { ...cur, pitch: 0, bearing: 0 };
      }
      if (mode.mode === 'follow') dispatch({ type: 'followStop' });
      else dispatch({ type: 'userMoved' });
      resetFollow();
      apply({ view: clampView(view, l) }, { animated: true });
      deps.announce('playback.announce.camera.preset', { preset: p });
    },

    centerOn(point) {
      const cur = currentView();
      dispatch({ type: 'userPan' });
      resetFollow();
      apply({ view: clampView({ ...cur, center: point }, limitsNow()) }, { animated: true });
    },

    startFollowNearest() {
      const states = nowStates();
      if (states.length === 0) return;
      const c = map.getCenter();
      const center: LngLat = [c.lng, c.lat];
      let best: VehicleState | null = null;
      let bestD = Infinity;
      // Following implies selected, and only cars and motorcycles are selectable (27.1, 27.5).
      for (const s of states) {
        if (!isSelectableVehicleType(s.vehicleType)) continue;
        const d = planeDistance([s.lon, s.lat], center);
        if (d < bestD || (d === bestD && best !== null && s.vehicleId < best.vehicleId)) {
          best = s;
          bestD = d;
        }
      }
      if (best !== null) beginFollow(best);
    },

    startFollow(vehicleId) {
      const s = findVehicle(vehicleId);
      if (s === undefined) return;
      if (!isSelectableVehicleType(s.vehicleType)) {
        deps.notify?.({ kind: 'notSelectable', vehicleKey: vehicleLabelKey(s) });
        return;
      }
      beginFollow(s);
    },
    selectVehicle(vehicleId) {
      const s = findVehicle(vehicleId);
      if (s === undefined) return;
      if (!isSelectableVehicleType(s.vehicleType)) {
        deps.notify?.({ kind: 'notSelectable', vehicleKey: vehicleLabelKey(s) });
        return;
      }
      if (mode.mode === 'follow') {
        // Switch the target with the usual glide; the clock is never touched (27.3).
        if (mode.vehicleId !== vehicleId) beginFollow(s);
        return;
      }
      if (selection.vehicleId === vehicleId && selection.present) return;
      selectedType = s.vehicleType;
      dispatchSelection({ type: 'select', vehicleId });
      deps.notify?.({ kind: 'selected', vehicleKey: vehicleLabelKey(s), vehicleId });
    },
    clearSelection() {
      if (mode.mode === 'follow') controller.stopFollow();
      dispatchSelection({ type: 'clear' });
    },
    focusSelected() {
      if (selection.vehicleId === null || mode.mode === 'follow') return;
      const s = findVehicle(selection.vehicleId);
      if (s === undefined) return;
      // Same ease as every other one-shot move; a focus view of the busiest area ends (21.22).
      dispatch({ type: 'userMoved' });
      resetFollow();
      apply(
        { view: clampView({ ...currentView(), center: [s.lon, s.lat] }, limitsNow()) },
        { animated: true },
      );
    },
    selection: () => selection,
    selectedPosition() {
      if (selection.vehicleId === null) return null;
      const s = findVehicle(selection.vehicleId);
      return s === undefined
        ? null
        : { position: [s.lon, s.lat], headingDeg: s.headingDeg, vehicleType: s.vehicleType };
    },
    selectedInfo() {
      if (selection.vehicleId === null) return null;
      const s = selection.present ? findVehicle(selection.vehicleId) : undefined;
      const type = s?.vehicleType ?? selectedType ?? '';
      let road: SelectedRoad | null = null;
      if (s !== undefined) {
        const index = edgeIndexNow();
        const hit =
          index.size === 0 ? null : index.nearest([s.lon, s.lat], NEAREST_EDGE_MAX_METERS);
        road =
          index.size === 0
            ? { kind: 'unavailable' }
            : hit === null
              ? { kind: 'offNetwork' }
              : { kind: 'edge', id: hit.id, name: hit.name, distanceMeters: hit.distanceMeters };
      }
      return {
        vehicleId: selection.vehicleId,
        vehicleKey: groupKeyFor(type),
        vehicleType: type,
        cardState: selectionCardState(selection, mode),
        speedMps: s === undefined ? 0 : speedOf(s.vehicleId),
        position: s === undefined ? null : [s.lon, s.lat],
        headingDeg: s?.headingDeg ?? null,
        road,
        following: mode.mode === 'follow' && mode.vehicleId === selection.vehicleId,
      };
    },

    stopFollow() {
      const wasFollowing = mode.mode === 'follow';
      dispatch({ type: 'followStop' });
      resetFollow();
      if (wasFollowing) deps.announce('playback.announce.camera.followStopped');
    },

    resumeFollow() {
      if (mode.mode !== 'free') return;
      // After a seek removed the followed vehicle there is no pending resume in the mode, but the
      // selection is kept (27.13): resuming follows the selected vehicle again.
      const id = mode.resumeVehicleId ?? (selection.present ? selection.vehicleId : null);
      if (id === null) return;
      const s = findVehicle(id);
      if (s === undefined) {
        dispatch({ type: 'seekRemovedTarget' });
        deps.announce('playback.announce.camera.targetLost');
        return;
      }
      dispatch({ type: 'resumeFollow' });
      beginFollow(s);
    },

    showBusiestArea() {
      const target = pickBusiestArea(ranking.compute());
      if (target === null) return;
      const cur = currentView();
      const fit = map.cameraForBounds(target.extent, { bearing: cur.bearing, pitch: cur.pitch });
      const view = clampView(
        {
          center: fit?.center ?? target.center,
          zoom: fit?.zoom ?? cur.zoom,
          bearing: cur.bearing,
          pitch: cur.pitch,
        },
        limitsNow(),
      );
      resetFollow();
      dispatch({ type: 'focusActivated', targetId: target.id });
      reason = { target, key: reasonKey(target) };
      if (target.kind !== 'stoppedCluster')
        deps.setSelectedFeature({ kind: 'edge', id: target.id });
      apply({ view }, { animated: true, durationMs: FOCUS_GLIDE_DURATION_MS });
      deps.announce('playback.announce.camera.focused', {
        reasonKey: reason.key,
        name: target.edgeName ?? target.edgeId ?? '',
      });
      notify();
    },

    orbitBy(dxPx, dyPx) {
      const cur = currentView();
      const view = clampView(
        {
          ...cur,
          bearing: cur.bearing + dxPx * 0.5,
          pitch: cur.pitch - dyPx * 0.5,
        },
        limitsNow(),
      );
      dispatch({ type: 'userDrag' });
      resetFollow();
      apply({ view }, { animated: false });
    },

    panByPixels(dxPx, dyPx) {
      dispatch({ type: 'userDrag' });
      resetFollow();
      apply({ panBy: [-dxPx, -dyPx] }, { animated: false });
    },

    notifyDragStart() {
      if (mode.mode === 'follow') {
        dispatch({ type: 'userDrag' });
        resetFollow();
      }
    },

    onSeek() {
      easeActive = false;
      easeUntilMs = 0;
      resetFollow();
      if (mode.mode === 'follow' && findVehicle(mode.vehicleId) === undefined) {
        // The selection stays, marked absent while it was followed, so "Resume" can be offered.
        dispatchSelection({ type: 'presence', present: false, following: true });
        dispatch({ type: 'seekRemovedTarget' });
        deps.announce('playback.announce.camera.targetLost');
      } else {
        refreshPresence();
      }
      ranking.invalidate();
    },

    onFrame(wallDtSeconds, speedMultiplier) {
      if (disposed) return;
      if (mode.mode !== 'follow') {
        refreshPresence();
        return;
      }
      const s = findVehicle(mode.vehicleId);
      if (s === undefined) {
        dispatchSelection({ type: 'presence', present: false, following: true });
        dispatch({ type: 'targetLost' });
        resetFollow();
        deps.announce('playback.announce.camera.targetLost');
        return;
      }
      if (easeActive && deps.nowMs() < easeUntilMs) {
        // The start view is still easing; the first step after it is a cut onto the target.
        resetAfterEase = true;
        return;
      }
      if (resetAfterEase) {
        resetAfterEase = false;
        resetFollow();
      }
      const reduced = deps.reducedMotion();
      const dt = Math.min(Math.max(wallDtSeconds, 0), CAMERA_MAX_DT_SECONDS);
      const step = stepFollow(
        follow,
        targetOf(s, speedOf(s.vehicleId)),
        dt,
        speedMultiplier,
        DEFAULT_FOLLOW_PARAMS,
        limitsNow(),
        reduced,
      );
      if (reduced && step.cut && lastReducedRecenterAt !== null) {
        // At most one re-center per wall second under Reduced_Motion (22.11).
        if (deps.nowMs() - lastReducedRecenterAt < FOLLOW_REDUCED_MIN_INTERVAL_MS) return;
      }
      if (reduced && step.cut) lastReducedRecenterAt = deps.nowMs();
      const [moveE, moveN] = [
        step.state.cameraM[0] - follow.cameraM[0],
        step.state.cameraM[1] - follow.cameraM[1],
      ];
      const turned = Math.abs(step.bearing - (follow.bearing ?? step.bearing));
      converged =
        dt > 0 && follow.camera !== null && Math.hypot(moveE, moveN) < 1e-3 && turned < 1e-3;
      follow = step.state;
      const cur = currentView();
      // Only the center and bearing follow the target; pitch and zoom belong to the user (22.7).
      apply({ view: { ...cur, center: step.center, bearing: step.bearing } }, { animated: false });
    },

    state: () => mode,
    needsFrame: () => mode.mode === 'follow' && !converged,
    version: () => version,
    followInfo() {
      if (mode.mode !== 'follow') return null;
      const s = findVehicle(mode.vehicleId);
      return s === undefined
        ? null
        : { vehicleKey: groupKeyFor(s.vehicleType), speedMps: speedOf(s.vehicleId) };
    },
    reason: () => reason,
    hasVisibleVehicle() {
      // A vehicle that can be followed: a car or a motorcycle (27.1).
      const n = deps.interpolator.sample(deps.clock.snapshot().timeSeconds, scratch);
      for (let i = 0; i < n; i += 1) {
        if (isSelectableVehicleType((scratch[i] as VehicleState).vehicleType)) return true;
      }
      return false;
    },
    canShowBusiest() {
      const r = ranking.cached() ?? ranking.compute();
      return pickBusiestArea(r) !== null;
    },
    refreshRanking() {
      ranking.compute();
      notify();
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    dispose() {
      if (disposed) return;
      // Write the view once more before the layers go (extends 1.5).
      try {
        deps.writeView(currentView());
      } catch {
        // The map may already be gone; the last written view stays.
      }
      disposed = true;
      map.off('moveend', onMoveEnd);
      listeners.clear();
    },
  };
  return controller;
}
