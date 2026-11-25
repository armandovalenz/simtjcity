// Selection card: shown only while something is selected, and built only from data the app already
// has. A selected vehicle gets the floating `VehicleCard` (27.7); a selected road segment shows its
// name or id and, when the run has them, its whole-run edge metrics. Nothing else is invented: there
// is no destination for a vehicle because the trajectories do not carry one.
import { useId, useSyncExternalStore, type ReactElement } from 'react';
import type { EdgeMetrics } from '../session/edge-metrics';
import { Icon, IconButton, cx, useT } from '../../../shared';
import type { CameraController } from '../camera/camera-controller';
import { MAP_CARD, TEXT_BUTTON } from './classes';
import { useOverlayT } from './overlay-catalog';
import { useInputModality } from './use-input-modality';
import { VehicleCard, type CardAnchorHost } from './VehicleCard';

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
  /** The map side of the vehicle card's placement; `null` until the map is ready (card stays docked). */
  anchorHost?: CardAnchorHost | null;
  /** Called after the vehicle card was closed, to return focus to the map. */
  onVehicleClosed?: () => void;
}

export function SelectionCard({
  controller,
  road,
  edgeMetrics,
  onClearRoad,
  onNotice,
  anchorHost = null,
  onVehicleClosed,
}: SelectionCardProps): ReactElement | null {
  const t = useT();
  const ot = useOverlayT();
  const titleId = useId();
  const modality = useInputModality();
  useSyncExternalStore(controller.subscribe, controller.version);
  const hasVehicle = controller.selection().vehicleId !== null;
  const vehicleCard = (
    <VehicleCard
      controller={controller}
      host={anchorHost}
      modality={modality}
      onClosed={() => {
        onVehicleClosed?.();
      }}
    />
  );
  // A selected vehicle takes the card; the road card shows when no vehicle is selected.
  if (hasVehicle || road === null) return vehicleCard;
  const metrics =
    road.kind === 'edge' ? edgeMetrics?.items.find((i) => i.edgeId === road.id) : undefined;
  return (
    <section
      aria-labelledby={titleId}
      data-testid="selection-card"
      className={cx(
        MAP_CARD,
        'pointer-events-auto flex w-72 max-w-full flex-col gap-1 p-3 text-sm',
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <h3 id={titleId} className="m-0 text-sm font-medium">
          {t(
            road.kind === 'junction'
              ? 'playback.sceneSummary.selectedJunction'
              : 'playback.sceneSummary.selected',
          )}
        </h3>
        <IconButton
          icon="x"
          iconSize={14}
          label={ot('ui.selection.dismiss')}
          variant="secondary"
          className="size-7"
          onClick={onClearRoad}
        />
      </div>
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
        <Icon name="car" />
        {ot('ui.selection.follow')}
      </button>
    </section>
  );
}
