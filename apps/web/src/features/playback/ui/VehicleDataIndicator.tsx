// The replay status chip: "Loading the 3D scene…", "Loading vehicles…", "No vehicles at this time"
// and "Vehicles hidden: off-road or broken trajectory" (Requirement 29.1, extended). Reads the chunk
// loader's state at the clock time, through the pure `vehicleDataStatus`, the map's own loaded state
// and the Road_Guard counts, then asks the pure `sceneStatus` which one is true right now. A seek
// into a chunk that is not decoded yet shows the loading chip instead of an empty road. While the
// Loading_Overlay (Requirement 26) is up its vehicle states are suppressed, so the two never say the
// same thing; the map-loading state stays, because the overlay does not cover tiles. A
// failed load is not shown here; the replay failure path already says so.
//
// The same facts also drive the centered "Loading simulated traffic…" card of the 3D view
// (`onTrafficLoading`, after the same delay). While that card is up, this chip leaves the
// "Loading vehicles…" text to it, so the two never say the same thing at once.
import { useEffect, useRef, useState, type ReactElement } from 'react';
import {
  createInterpolator,
  vehicleDataStatus,
  type Interpolator,
  type SimulationClock,
  type TrackWindow,
  type VehicleDataStatus,
  type VehicleState,
} from '@simtj/playback';
import type { ChunkLoader } from '../chunks/chunk-loader';
import type { Map as MlMap } from 'maplibre-gl';
import { InProgressIcon } from '../../../shared/icons';
import { useOverlayT, type OverlayKey } from './overlay-catalog';
import {
  isLoadingStatus,
  sceneStatus,
  trafficLoading,
  type SceneStatus,
  type TrafficLoading,
} from './scene-status';
import { useDelayedFlag } from './use-delayed-flag';
import { useMapBusy } from './use-map-settled';
/** The pill appears after this long in `loading`, so a quick load never flashes it. */
export const VEHICLE_LOADING_DELAY_MS = 300;
/** How often the status is re-read while the clock runs (a seek or a chunk change reads at once). */
export const VEHICLE_STATUS_POLL_MS = 250;
export interface VehicleDataIndicatorProps {
  loader: ChunkLoader | null;
  loaderVersion: number;
  /** Chunks in the run (the manifest's trajectory keys). */
  chunkCount: number;
  clock: Pick<SimulationClock, 'snapshot' | 'subscribe'> | null;
  /** The replay is on screen and has vehicles to show (not LIVE, not a failed or missing run). */
  active: boolean;
  /** The Loading_Overlay is up: it owns the first load. */
  overlayVisible: boolean;
  /** The map, to know whether its style, tiles, terrain and buildings are still loading. */
  map?: MlMap | null;
  /** The Map_Provider has not reported the map ready yet (its style and first tiles load). */
  mapLoading?: boolean;
  /** The Road_Guard index is still being built (and has not failed). */
  guardLoading?: boolean;
  /** Vehicles active and hidden by the Road_Guard at the last frame; `null` before the first. */
  frame?: () => { total: number; hidden: number } | null;
  /** Test seam; defaults to `VEHICLE_LOADING_DELAY_MS`. */
  delayMs?: number;
  /**
   * Receives what the centered traffic card should say (`trafficLoading`, after the loading delay).
   * When given, the chip leaves "Loading vehicles…" to that card while it is up.
   */
  onTrafficLoading?: (state: TrafficLoading) => void;
}
/** The status at the clock time, or `null` while there is nothing to judge. */
function useVehicleDataStatus(
  p: Pick<
    VehicleDataIndicatorProps,
    'loader' | 'loaderVersion' | 'clock' | 'active' | 'chunkCount'
  >,
): VehicleDataStatus | null {
  const [status, setStatus] = useState<VehicleDataStatus | null>(null);
  const cache = useRef<{ window: TrackWindow | null; interpolator: Interpolator | null }>({
    window: null,
    interpolator: null,
  });
  const scratch = useRef<VehicleState[]>([]);
  const { loader, clock, active, loaderVersion, chunkCount } = p;
  useEffect(() => {
    if (!active || loader === null || clock === null) {
      setStatus(null);
      return undefined;
    }
    const read = (): void => {
      const t = clock.snapshot().timeSeconds;
      const window = loader.window();
      const { requiredReady } = loader.status();
      if (cache.current.window !== window) {
        cache.current = {
          window,
          interpolator: window === null ? null : createInterpolator(window),
        };
      }
      const vehicleCount =
        requiredReady && cache.current.interpolator !== null
          ? cache.current.interpolator.sample(t, scratch.current)
          : 0;
      const next = vehicleDataStatus({
        failed: loader.failure() !== null,
        timeSeconds: t,
        window,
        requiredReady,
        chunkCount,
        vehicleCount,
      });
      setStatus((prev) => (prev === next ? prev : next));
    };
    read();
    const offClock = clock.subscribe(read);
    const offLoader = loader.onChange(read);
    const poll = setInterval(read, VEHICLE_STATUS_POLL_MS);
    return () => {
      offClock();
      offLoader();
      clearInterval(poll);
    };
  }, [loader, clock, active, loaderVersion, chunkCount]);
  return status;
}
const TEXT: Record<Exclude<SceneStatus, 'none'>, OverlayKey> = {
  sceneLoading: 'ui.scene.loading',
  vehiclesLoading: 'ui.vehicles.loading',
  noVehiclesAtTime: 'ui.vehicles.empty',
  vehiclesHiddenByGuard: 'ui.vehicles.hiddenByGuard',
};
const TESTID: Record<Exclude<SceneStatus, 'none'>, string> = {
  sceneLoading: 'scene-loading-pill',
  vehiclesLoading: 'vehicle-loading-pill',
  noVehiclesAtTime: 'vehicle-empty-hint',
  vehiclesHiddenByGuard: 'vehicle-hidden-hint',
};

/** The Road_Guard counts of the last frame, re-read on the status poll. */
function useFrameCounts(
  frame: VehicleDataIndicatorProps['frame'],
  active: boolean,
): { total: number; hidden: number } | null {
  const [counts, setCounts] = useState<{ total: number; hidden: number } | null>(null);
  useEffect(() => {
    if (frame === undefined || !active) {
      setCounts(null);
      return undefined;
    }
    const read = (): void => {
      const next = frame();
      setCounts((prev) =>
        prev?.total === next?.total && prev?.hidden === next?.hidden ? prev : next,
      );
    };
    read();
    const poll = setInterval(read, VEHICLE_STATUS_POLL_MS);
    return () => {
      clearInterval(poll);
    };
  }, [frame, active]);
  return counts;
}

export function VehicleDataIndicator(p: VehicleDataIndicatorProps): ReactElement | null {
  const ot = useOverlayT();
  const vehicleData = useVehicleDataStatus(p);
  const mapBusy = useMapBusy(p.map ?? null);
  const counts = useFrameCounts(p.frame, p.active);
  const facts = {
    vehiclesExpected: p.active,
    guardLoading: p.guardLoading === true,
    vehicleData,
    guardedActive: counts?.total ?? null,
    hiddenByGuard: counts?.hidden ?? null,
    overlayVisible: p.overlayVisible,
  };
  const status = sceneStatus({ ...facts, sceneLoading: mapBusy || p.mapLoading === true });
  const loading = isLoadingStatus(status);
  const delayMs = p.delayMs ?? VEHICLE_LOADING_DELAY_MS;
  const delayed = useDelayedFlag(loading, delayMs);
  const traffic = trafficLoading(facts);
  const trafficDelayed = useDelayedFlag(traffic !== 'none', delayMs);
  const trafficShown: TrafficLoading = trafficDelayed ? traffic : 'none';
  const { onTrafficLoading } = p;
  // Reported only when the value changes, so the parent re-renders once per change, never per frame.
  const reported = useRef<{ to: typeof onTrafficLoading; value: TrafficLoading } | null>(null);
  useEffect(() => {
    const last = reported.current;
    if (last !== null && last.to === onTrafficLoading && last.value === trafficShown) return;
    reported.current = { to: onTrafficLoading, value: trafficShown };
    onTrafficLoading?.(trafficShown);
  }, [trafficShown, onTrafficLoading]);
  const centered = onTrafficLoading !== undefined && trafficShown !== 'none';
  const shown =
    status === 'none'
      ? null
      : loading && !delayed
        ? null
        : centered && status === 'vehiclesLoading'
          ? null
          : status;
  const pill =
    'simtj-map-card pointer-events-none inline-flex items-center gap-1.5 rounded-full border border-map-overlay-line bg-map-overlay/70 px-2.5 py-1 text-xs font-medium text-on-map-overlay shadow-overlay backdrop-blur-md';
  // One live region that is always mounted, so a screen reader hears the text when it appears. It
  // speaks on a change of text only, so a status that stays the same is not read again.
  return (
    <span role="status" aria-live="polite" data-testid="vehicle-data-status">
      {shown === null ? null : (
        <span data-testid={TESTID[shown]} data-status={shown} className={pill}>
          {isLoadingStatus(shown) ? <InProgressIcon size={14} /> : null}
          {ot(TEXT[shown])}
        </span>
      )}
    </span>
  );
}
