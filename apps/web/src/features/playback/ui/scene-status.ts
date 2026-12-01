// What the replay view says about its own progress (the "rendering is in progress" chip). Pure:
// the view feeds it facts it already measures and shows the one status that is true right now.
// A status says "loading" only while something is loading; once everything is ready it is `none`,
// `noVehiclesAtTime` or `vehiclesHiddenByGuard`, each a statement about data that is already there.
// A failed load is `none` here: the replay failure path owns the error message, and this chip never
// fakes progress for it.
import type { VehicleDataStatus } from '@simtj/playback';

export type SceneStatus =
  | 'none'
  /** The map style, tiles, terrain or buildings are still loading. */
  | 'sceneLoading'
  /** The road network index or a trajectory chunk the playhead needs is still loading. */
  | 'vehiclesLoading'
  /** The run has vehicles, but none is active at the playhead time. */
  | 'noVehiclesAtTime'
  /** Vehicles are active now, but the Road_Guard hid every one (off-road or broken trajectory). */
  | 'vehiclesHiddenByGuard';

export interface SceneStatusInput {
  /** The map exists and is not settled (`!map.loaded()`); `false` when there is no map to judge. */
  sceneLoading: boolean;
  /** A replay with a vehicle layer is on screen (not LIVE, not a failed or missing run). */
  vehiclesExpected: boolean;
  /** The Road_Guard index is still being built (and has not failed). */
  guardLoading: boolean;
  /**
   * The chunk loader's verdict at the playhead (`vehicleDataStatus`), or `null` while there is no
   * loader or the session has not reached the replay yet, which is still loading.
   */
  vehicleData: VehicleDataStatus | null;
  /** Vehicles the layer drew candidates for at the last frame (after the Road_Guard), or `null`. */
  guardedActive: number | null;
  /** Active vehicles the Road_Guard did not draw at the last frame, or `null`. */
  hiddenByGuard: number | null;
  /** The Loading_Overlay is up and owns the vehicle loading message. */
  overlayVisible: boolean;
}

export function sceneStatus(i: SceneStatusInput): SceneStatus {
  // The Loading_Overlay lists the replay data and the models, not the map tiles, so it silences the
  // vehicle states only; "Loading the 3D scene…" stays true while it is up.
  if (i.sceneLoading) return 'sceneLoading';
  if (i.overlayVisible || !i.vehiclesExpected) return 'none';
  if (i.vehicleData === 'failed') return 'none';
  if (i.guardLoading || i.vehicleData === null || i.vehicleData === 'loading') {
    return 'vehiclesLoading';
  }
  if (i.vehicleData === 'empty') return 'noVehiclesAtTime';
  if (i.guardedActive === 0 && (i.hiddenByGuard ?? 0) > 0) return 'vehiclesHiddenByGuard';
  return 'none';
}

/** The two loading states show after a delay (no flicker); the two explanations show at once. */
export function isLoadingStatus(s: SceneStatus): boolean {
  return s === 'sceneLoading' || s === 'vehiclesLoading';
}

/**
 * The centered "Loading simulated traffic…" card of the 3D view: what is still loading before the
 * first vehicles are drawn. Read from the same facts as `sceneStatus`, so the two never disagree.
 * `trajectories`: the trajectory chunk the playhead needs is being fetched or decoded (or the
 * loader has not reached the replay yet). `roads`: the trajectories are there, but the Road_Guard
 * index the layer needs to draw them is still being built. `none` once a vehicle is drawn, while
 * the Loading_Overlay owns the first load, when no vehicles are expected, and when the load failed
 * (the failure path says that; this card never stands in for it). Map tiles are not its concern:
 * "Loading the 3D scene…" stays on the chip row.
 */
export type TrafficLoading = 'none' | 'trajectories' | 'roads';

export function trafficLoading(i: Omit<SceneStatusInput, 'sceneLoading'>): TrafficLoading {
  if (i.overlayVisible || !i.vehiclesExpected) return 'none';
  if (i.vehicleData === 'failed') return 'none';
  if ((i.guardedActive ?? 0) > 0) return 'none';
  if (i.vehicleData === null || i.vehicleData === 'loading') return 'trajectories';
  if (i.guardLoading) return 'roads';
  return 'none';
}
