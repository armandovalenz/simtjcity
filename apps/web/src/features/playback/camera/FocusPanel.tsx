// Focus_Panel (Requirements 22.12, 22.17 to 22.22): one native "Show busiest area" button with a
// reason line. The button (`FocusButton`) lives in the left panel and the reason line (`FocusCard`)
// floats over the map; `FocusPanel` is both together. It is opt-in: nothing here moves the camera until the user activates it. After
// activation the reason line shows the reason in the words of the target kind, then the road
// segment name or ID, the value with its unit, the scope and the provenance (run and network
// revision). It reads the ranking through the controller and adds no fetch.
import { useEffect, useSyncExternalStore, type ReactElement } from 'react';
import type { FocusTarget } from '@simtj/playback';
import { useT } from '../../../shared';
import { MAP_CARD, TEXT_BUTTON } from '../ui/classes';
import type { PlaybackKey } from '../playback-key';
import type { CameraController } from './camera-controller';

const UNIT_KEY: Record<FocusTarget['unit'], PlaybackKey> = {
  percent: 'playback.focus.unit.percent',
  metersPerSecond: 'playback.focus.unit.metersPerSecond',
  vehicles: 'playback.focus.unit.vehicles',
};

export interface FocusButtonProps {
  controller: CameraController;
  /** Calls `fn` every `ms`; returns the stop function (injected, so tests need no real timer). */
  every: (fn: () => void, ms: number) => () => void;
  /** The cluster ranking refresh period while the panel is open (17: at most once per second). */
  refreshMs?: number;
}

export interface FocusCardProps {
  controller: CameraController;
  runId: string;
  networkRevisionId: string;
}

export type FocusPanelProps = FocusButtonProps & FocusCardProps;

const round = (n: number): string => String(Math.round(n * 100) / 100);

/** The opt-in button and, when no ranking exists, the reason it is disabled. */
export function FocusButton({
  controller,
  every,
  refreshMs = 1000,
}: FocusButtonProps): ReactElement {
  const t = useT();
  useSyncExternalStore(controller.subscribe, controller.version);
  // Ranking on open and then at most once per wall second (the controller also invalidates on seek).
  useEffect(() => {
    controller.refreshRanking();
    return every(() => {
      controller.refreshRanking();
    }, refreshMs);
  }, [controller, every, refreshMs]);
  const available = controller.canShowBusiest();
  return (
    <div className="flex flex-col gap-1">
      <button
        type="button"
        className={TEXT_BUTTON}
        disabled={!available}
        aria-describedby={available ? undefined : 'pb-focus-unavailable'}
        onClick={() => {
          controller.showBusiestArea();
        }}
      >
        {t('playback.focus.showBusiest')}
      </button>
      {available ? null : (
        <p id="pb-focus-unavailable" className="m-0 text-xs text-muted">
          {t('playback.focus.noEdgeMetrics')}
        </p>
      )}
    </div>
  );
}

/** The reason line after activation: kind, road segment, value, scope and provenance. */
export function FocusCard({
  controller,
  runId,
  networkRevisionId,
}: FocusCardProps): ReactElement | null {
  const t = useT();
  useSyncExternalStore(controller.subscribe, controller.version);
  const reason = controller.reason();
  const target = reason?.target;
  if (reason === null || target === undefined) return null;
  return (
    <div
      role="group"
      aria-label={t('playback.focus.showBusiest')}
      data-testid="focus-card"
      className={`${MAP_CARD} pointer-events-auto flex max-w-80 flex-col gap-0.5 px-3 py-2 text-sm`}
    >
      <p className="m-0 font-medium">{t(`playback.${reason.key}`)}</p>
      {target.edgeRelation === 'none' ? null : (
        <p className="m-0">
          {target.edgeRelation === 'near'
            ? t('playback.focus.near', { name: target.edgeName ?? target.edgeId ?? '' })
            : (target.edgeName ?? target.edgeId ?? '')}
        </p>
      )}
      <p className="m-0">
        {t('playback.focus.value', {
          value: round(target.value),
          unit: t(UNIT_KEY[target.unit]),
        })}
      </p>
      <p className="m-0 text-muted">
        {t(
          target.scope === 'wholeRun'
            ? 'playback.focus.scope.wholeRun'
            : 'playback.focus.scope.atTime',
        )}
      </p>
      <p className="m-0 text-xs text-muted">
        {t('playback.focus.provenance', { runId, networkRevisionId })}
      </p>
    </div>
  );
}

export function FocusPanel(props: FocusPanelProps): ReactElement {
  return (
    <div>
      <FocusButton
        controller={props.controller}
        every={props.every}
        {...(props.refreshMs === undefined ? {} : { refreshMs: props.refreshMs })}
      />
      <FocusCard
        controller={props.controller}
        runId={props.runId}
        networkRevisionId={props.networkRevisionId}
      />
    </div>
  );
}
