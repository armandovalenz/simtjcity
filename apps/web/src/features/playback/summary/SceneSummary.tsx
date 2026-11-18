// Scene_Summary (Requirements 6.6, 10.6, 10.9, 10.10, 14.16). A labelled section, not a live
// region, so it never interrupts a screen reader on a tick. The caller refreshes the model at 1 Hz.
import type { ReactElement } from 'react';
import type { SceneSummaryModel } from '@simtj/playback';
import { Panel, useT } from '../../../shared';

const MODE_KEY = {
  LIVE: 'labels.live',
  REPLAY: 'labels.replay',
  NO_RUN: 'labels.noRun',
} as const;

const round = (n: number): string => String(Math.round(n * 100) / 100);

export function SceneSummary({ model }: { model: SceneSummaryModel }): ReactElement {
  const t = useT();
  const { selected } = model;
  return (
    <Panel aria-labelledby="pb-scene-summary-title" className="mt-3">
      <h2 id="pb-scene-summary-title" className="m-0 mb-3 text-lg font-semibold">
        {t('playback.sceneSummary.title')}
      </h2>
      <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
        <dt className="font-medium text-muted">{t('playback.sceneSummary.mode')}</dt>
        <dd className="m-0">{t(MODE_KEY[model.mode])}</dd>
        <dt className="font-medium text-muted">{t('playback.sceneSummary.time')}</dt>
        <dd className="m-0">
          {t('playback.timeOf', { time: model.timeText, duration: model.durationText })}
        </dd>
        <dt className="font-medium text-muted">{t('playback.sceneSummary.shown')}</dt>
        <dd className="m-0">
          {model.shownCount === model.totalCount
            ? String(model.shownCount)
            : t('playback.sceneSummary.shownOf', {
                shown: String(model.shownCount),
                total: String(model.totalCount),
              })}
        </dd>
        <dt className="font-medium text-muted">{t('playback.sceneSummary.byClass')}</dt>
        <dd className="m-0">
          <ul className="m-0 list-none p-0">
            {model.perGroup.map((g) => (
              <li key={g.key}>
                {t('playback.sceneSummary.classCount', {
                  label: t(`playback.vehicleType.${g.key}`),
                  count: String(g.count),
                })}
              </li>
            ))}
          </ul>
        </dd>
        {selected === null ? null : (
          <>
            <dt className="font-medium text-muted">
              {t(
                selected.kind === 'edge'
                  ? 'playback.sceneSummary.selected'
                  : 'playback.sceneSummary.selectedJunction',
              )}
            </dt>
            <dd className="m-0">
              <p>{selected.name ?? selected.id}</p>
              {selected.metrics === 'unavailable' ? (
                <p>{t('playback.sceneSummary.metricsUnavailable')}</p>
              ) : (
                <ul className="m-0 list-none p-0">
                  <li>
                    {t('playback.sceneSummary.meanSpeed', {
                      value: round(selected.metrics.meanSpeedMps),
                    })}
                  </li>
                  <li>
                    {t('playback.sceneSummary.meanWaiting', {
                      value: round(selected.metrics.meanWaitingTimeSeconds),
                    })}
                  </li>
                  <li>
                    {t('playback.sceneSummary.occupancy', {
                      value: round(selected.metrics.occupancyPercent),
                    })}
                  </li>
                </ul>
              )}
            </dd>
          </>
        )}
      </dl>
      {model.terrainNote ? (
        <p className="mt-3 text-sm text-muted">{t('playback.terrainNote')}</p>
      ) : null}
      <p className="mt-3 inline-block rounded-md bg-simulated-bg px-3 py-1 text-sm font-medium text-simulated-fg">
        {t('playback.simulatedNote')}
      </p>
    </Panel>
  );
}
