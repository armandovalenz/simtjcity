// Selection card: shown only while something is selected, and built only from data the app already
// has. A followed vehicle shows its id, class and speed; a selected road segment shows its name or
// id and, when the run has them, its whole-run edge metrics. Nothing else is invented: there is no
// destination or road name for a vehicle because the trajectories do not carry them.
import { useId, useSyncExternalStore, type ReactElement } from 'react';
import type { EdgeMetrics } from '../session/edge-metrics';
import { cx, useT } from '../../../shared';
import type { CameraController } from '../camera/camera-controller';
import { SURFACE, TEXT_BUTTON } from './classes';
import { Icon } from './icons';
import { useOverlayT } from './overlay-catalog';

const round = (n: number): string => String(Math.round(n * 100) / 100);

export interface SelectedRoad {
  kind: 'edge' | 'junction';
  id: string;
  name: string | null;
}

export interface SelectionCardProps {
  controller: CameraController;
  road: SelectedRoad | null;
  edgeMetrics: EdgeMetrics | null;
  onClearRoad: () => void;
  onNotice: (notice: 'noVehicle') => void;
}

export function SelectionCard({
  controller,
  road,
  edgeMetrics,
  onClearRoad,
  onNotice,
}: SelectionCardProps): ReactElement | null {
  const t = useT();
  const ot = useOverlayT();
  const titleId = useId();
  useSyncExternalStore(controller.subscribe, controller.version);
  const mode = controller.state();
  const following = mode.mode === 'follow';
  // A selected vehicle is the one the camera follows (a click on a vehicle starts the follow).
  const vehicleId = mode.mode === 'follow' ? mode.vehicleId : null;
  if (vehicleId === null && road === null) return null;
  const info = following ? controller.followInfo() : null;
  const metrics =
    road?.kind === 'edge' ? edgeMetrics?.items.find((i) => i.edgeId === road.id) : undefined;
  return (
    <section
      aria-labelledby={titleId}
      data-testid="selection-card"
      className={cx(SURFACE, 'pointer-events-auto flex w-72 max-w-full flex-col gap-1 p-3 text-sm')}
    >
      <div className="flex items-center justify-between gap-2">
        <h3 id={titleId} className="m-0 text-sm font-medium">
          {vehicleId !== null
            ? ot('ui.selection.title')
            : t(
                road?.kind === 'junction'
                  ? 'playback.sceneSummary.selectedJunction'
                  : 'playback.sceneSummary.selected',
              )}
        </h3>
        <button
          type="button"
          aria-label={ot('ui.selection.dismiss')}
          title={ot('ui.selection.dismiss')}
          className="inline-flex size-7 items-center justify-center rounded-md border border-line bg-surface text-primary hover:bg-primary-container"
          onClick={() => {
            if (vehicleId !== null) controller.stopFollow();
            else onClearRoad();
          }}
        >
          <Icon name="close" size={14} />
        </button>
      </div>
      {vehicleId !== null ? (
        <>
          <p className="m-0 font-medium">{ot('ui.selection.vehicle', { id: vehicleId })}</p>
          {info === null ? null : (
            <>
              <p className="m-0">{t(`playback.vehicleType.${info.vehicleKey}`)}</p>
              <p className="m-0">{ot('ui.selection.speed', { value: round(info.speedMps) })}</p>
            </>
          )}
        </>
      ) : road === null ? null : (
        <>
          <p className="m-0 font-medium">{road.name ?? road.id}</p>
          {metrics === undefined ? null : (
            <>
              <p className="m-0">
                {t('playback.sceneSummary.meanSpeed', { value: round(metrics.meanSpeedMps) })}
              </p>
              <p className="m-0">
                {t('playback.sceneSummary.meanWaiting', {
                  value: round(metrics.meanWaitingTimeSeconds),
                })}
              </p>
              <p className="m-0">
                {t('playback.sceneSummary.occupancy', { value: round(metrics.occupancyPercent) })}
              </p>
              <p className="m-0 text-xs text-muted">{ot('ui.selection.wholeRun')}</p>
            </>
          )}
          <button
            type="button"
            className={cx(TEXT_BUTTON, 'mt-1')}
            onClick={() => {
              if (controller.hasVisibleVehicle()) controller.startFollowNearest();
              else onNotice('noVehicle');
            }}
          >
            {ot('ui.selection.follow')}
          </button>
        </>
      )}
    </section>
  );
}
