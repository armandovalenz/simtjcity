// The centered "Loading simulated traffic…" card of the 3D view. It shows while the trajectories
// the playhead needs are fetched or decoded, or the Road_Guard index is built, and no vehicle is
// drawn yet; the decision is `trafficLoading` (scene-status.ts), fed by `VehicleDataIndicator` from
// the chunk loader, the clock and the layer's frame counts. It never takes pointer input, so the map
// stays usable under it. The byte line is the loader's real progress for the chunks the playhead
// needs; without it there is no line, never an invented percentage. A failed load hides the card:
// the replay failure path (banner and snackbar) says what happened.
//
// The status region is always mounted so a screen reader hears the card once when it appears. The
// byte line is hidden from it, so each download step is not read out.
import type { ReactElement } from 'react';
import { megabytes } from '@simtj/playback';
import { cx } from '../../../shared';
import type { ChunkProgress } from '../chunks/chunk-loader';
import { Spinner } from '../loading/LoadingOverlay';
import { MAP_CARD } from './classes';
import { useOverlayT } from './overlay-catalog';
import type { TrafficLoading } from './scene-status';

export interface TrafficLoadingCardProps {
  state: TrafficLoading;
  /** Bytes of the chunks the playhead needs, from `loader.progress()`; `null` when unknown. */
  progress: ChunkProgress | null;
  /** Effective Reduced_Motion: the spinner stands still. */
  reducedMotion: boolean;
}

export function TrafficLoadingCard({
  state,
  progress,
  reducedMotion,
}: TrafficLoadingCardProps): ReactElement {
  const ot = useOverlayT();
  const detail = (): string | null => {
    if (state === 'roads') return ot('ui.traffic.roads');
    if (progress === null) return null;
    const { loadedBytes, totalBytes } = progress;
    if (totalBytes !== null && totalBytes > 0) {
      return loadedBytes >= totalBytes
        ? ot('ui.traffic.decoding', { total: megabytes(totalBytes) })
        : ot('ui.traffic.bytes', { loaded: megabytes(loadedBytes), total: megabytes(totalBytes) });
    }
    return loadedBytes > 0
      ? ot('ui.traffic.bytesUnknown', { loaded: megabytes(loadedBytes) })
      : null;
  };
  const line = state === 'none' ? null : detail();
  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="traffic-loading"
      className="pointer-events-none absolute top-1/2 left-1/2 z-30 w-max max-w-[min(20rem,80%)] -translate-x-1/2 -translate-y-1/2"
    >
      {state === 'none' ? null : (
        <div
          data-testid="traffic-loading-card"
          data-state={state}
          className={cx(MAP_CARD, 'flex items-start gap-3 px-4 py-3 text-sm')}
        >
          <Spinner reducedMotion={reducedMotion} testId="traffic-loading-spinner" />
          <div className="flex min-w-0 flex-col gap-0.5">
            <p className="m-0 font-medium">{ot('ui.traffic.title')}</p>
            {line === null ? null : (
              <p
                data-testid="traffic-loading-detail"
                // The roads line is a change of phase worth hearing; byte counts are not.
                aria-hidden={state === 'trajectories' ? true : undefined}
                className="m-0 text-xs tabular-nums"
              >
                {line}
              </p>
            )}
            <p className="m-0 text-xs text-muted">{ot('ui.traffic.note')}</p>
          </div>
        </div>
      )}
    </div>
  );
}
