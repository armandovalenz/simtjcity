// Focus_Panel (Requirements 22.12, 22.17 to 22.22): one native "Show busiest area" button with a
// reason line. It is opt-in: nothing here moves the camera until the user activates it. After
// activation the reason line shows the reason in the words of the target kind, then the road
// segment name or ID, the value with its unit, the scope and the provenance (run and network
// revision). It reads the ranking through the controller and adds no fetch.
import { useEffect, useSyncExternalStore, type ReactElement } from 'react';
import type { FocusTarget } from '@simtj/playback';
import { usePlaybackT, type PlaybackKey } from '../pending-catalog';
import type { CameraController } from './camera-controller';

const UNIT_KEY: Record<FocusTarget['unit'], PlaybackKey> = {
  percent: 'focus.unit.percent',
  metersPerSecond: 'focus.unit.metersPerSecond',
  vehicles: 'focus.unit.vehicles',
};

export interface FocusPanelProps {
  controller: CameraController;
  runId: string;
  networkRevisionId: string;
  /** Calls `fn` every `ms`; returns the stop function (injected, so tests need no real timer). */
  every: (fn: () => void, ms: number) => () => void;
  /** The cluster ranking refresh period while the panel is open (17: at most once per second). */
  refreshMs?: number;
}

const round = (n: number): string => String(Math.round(n * 100) / 100);

export function FocusPanel({
  controller,
  runId,
  networkRevisionId,
  every,
  refreshMs = 1000,
}: FocusPanelProps): ReactElement {
  const t = usePlaybackT();
  useSyncExternalStore(controller.subscribe, controller.version);
  const reason = controller.reason();
  // Ranking on open and then at most once per wall second (the controller also invalidates on seek).
  useEffect(() => {
    controller.refreshRanking();
    return every(() => {
      controller.refreshRanking();
    }, refreshMs);
  }, [controller, every, refreshMs]);
  const available = controller.canShowBusiest();
  const target = reason?.target;
  return (
    <div>
      <button
        type="button"
        disabled={!available}
        aria-describedby={available ? undefined : 'pb-focus-unavailable'}
        onClick={() => {
          controller.showBusiestArea();
        }}
      >
        {t('focus.showBusiest')}
      </button>
      {available ? null : <p id="pb-focus-unavailable">{t('focus.noEdgeMetrics')}</p>}
      {reason === null || target === undefined ? null : (
        <div role="group" aria-label={t('focus.showBusiest')}>
          <p>{t(reason.key)}</p>
          {target.edgeRelation === 'none' ? null : (
            <p>
              {target.edgeRelation === 'near'
                ? t('focus.near', { name: target.edgeName ?? target.edgeId ?? '' })
                : (target.edgeName ?? target.edgeId ?? '')}
            </p>
          )}
          <p>{t('focus.value', { value: round(target.value), unit: t(UNIT_KEY[target.unit]) })}</p>
          <p>{t(target.scope === 'wholeRun' ? 'focus.scope.wholeRun' : 'focus.scope.atTime')}</p>
          <p>{t('focus.provenance', { runId, networkRevisionId })}</p>
        </div>
      )}
    </div>
  );
}
