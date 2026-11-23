// Scene_Summary (Requirements 6.6, 10.6, 10.9, 10.10, 14.16). A labelled section, not a live
// region, so it never interrupts a screen reader on a tick. The caller refreshes the model at 1 Hz.
import type { ReactElement } from 'react';
import type { SceneSummaryModel } from '@simtj/playback';
import { useT } from '../../../shared';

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
    <section aria-labelledby="pb-scene-summary-title">
      <h2 id="pb-scene-summary-title">{t('playback.sceneSummary.title')}</h2>
      <dl>
        <dt>{t('playback.sceneSummary.mode')}</dt>
        <dd>{t(MODE_KEY[model.mode])}</dd>
        <dt>{t('playback.sceneSummary.time')}</dt>
        <dd>{t('playback.timeOf', { time: model.timeText, duration: model.durationText })}</dd>
        <dt>{t('playback.sceneSummary.shown')}</dt>
        <dd>
          {model.shownCount === model.totalCount
            ? String(model.shownCount)
            : t('playback.sceneSummary.shownOf', {
                shown: String(model.shownCount),
                total: String(model.totalCount),
              })}
        </dd>
        {model.hiddenByRoadGuard === null ? null : (
          <>
            <dt>{t('playback.sceneSummary.hiddenByRoadGuard')}</dt>
            <dd>{String(model.hiddenByRoadGuard)}</dd>
          </>
        )}
        <dt>{t('playback.sceneSummary.byClass')}</dt>
        <dd>
          <ul>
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
            <dt>
              {t(
                selected.kind === 'edge'
                  ? 'playback.sceneSummary.selected'
                  : 'playback.sceneSummary.selectedJunction',
              )}
            </dt>
            <dd>
              <p>{selected.name ?? selected.id}</p>
              {selected.metrics === 'unavailable' ? (
                <p>{t('playback.sceneSummary.metricsUnavailable')}</p>
              ) : (
                <ul>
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
      {model.hiddenByRoadGuard !== null && model.hiddenByRoadGuard > 0 ? (
        <p>{t('playback.sceneSummary.hiddenNote')}</p>
      ) : null}
      {model.terrainNote ? <p>{t('playback.terrainNote')}</p> : null}
      <p>{t('playback.simulatedNote')}</p>
    </section>
  );
}
