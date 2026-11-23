// "Loading vehicles…" pill and the "No vehicles at this time" hint (Requirement 29.1). Reads the
// chunk loader's state at the clock time, through the pure `vehicleDataStatus`, so a seek into a
// chunk that is not decoded yet shows a pill instead of an empty road. It covers later chunk gaps
// only: while the Loading_Overlay (Requirement 26) is up the pill is suppressed, so the two never
// show together. A failed load is not shown here; the replay failure path already says so.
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
import { Spinner } from '../loading/LoadingOverlay';
import { useOverlayT } from './overlay-catalog';
import { useDelayedFlag } from './use-delayed-flag';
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
  reducedMotion: boolean;
  /** Test seam; defaults to `VEHICLE_LOADING_DELAY_MS`. */
  delayMs?: number;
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
export function VehicleDataIndicator(p: VehicleDataIndicatorProps): ReactElement | null {
  const ot = useOverlayT();
  const status = useVehicleDataStatus(p);
  const loading = status === 'loading' && !p.overlayVisible;
  const showLoading = useDelayedFlag(loading, p.delayMs ?? VEHICLE_LOADING_DELAY_MS);
  const showEmpty = status === 'empty' && !p.overlayVisible;
  const pill =
    'simtj-map-card pointer-events-none inline-flex items-center gap-1.5 rounded-full border border-map-overlay-line bg-map-overlay/70 px-2.5 py-1 text-xs font-medium text-on-map-overlay shadow-overlay backdrop-blur-md';
  // One live region that is always mounted, so a screen reader hears the text when it appears.
  return (
    <span role="status" aria-live="polite" data-testid="vehicle-data-status">
      {showLoading ? (
        <span data-testid="vehicle-loading-pill" className={pill}>
          <Spinner reducedMotion={p.reducedMotion} testId="vehicle-loading-spinner" />
          {ot('ui.vehicles.loading')}
        </span>
      ) : showEmpty ? (
        <span data-testid="vehicle-empty-hint" className={pill}>
          {ot('ui.vehicles.empty')}
        </span>
      ) : null}
    </span>
  );
}
