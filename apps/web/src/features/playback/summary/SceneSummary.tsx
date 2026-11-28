// Scene_Summary (Requirements 6.6, 10.6, 10.9, 10.10, 14.16). A labelled section, not a live
// region, so it never interrupts a screen reader on a tick. The caller refreshes the model at 1 Hz.
import type { ComponentProps, ReactElement } from 'react';
import type { SceneSummaryModel } from '@simtj/playback';
import { Panel, useT } from '../../../shared';
import { PEDESTRIAN_NOTE_KEY } from '../pedestrians/PedestrianLabel';
import type { PedestrianNote } from '../pedestrians/use-pedestrian-session';

/** The summary section without the card chrome, for the floating panel. */
function PlainSection(props: ComponentProps<'section'>): ReactElement {
  return <section {...props} />;
}
const MODE_KEY = {
  LIVE: 'labels.live',
  REPLAY: 'labels.replay',
  NO_RUN: 'labels.noRun',
} as const;

const round = (n: number): string => String(Math.round(n * 100) / 100);

export function SceneSummary({
  model,
  ambientNote = null,
  hideTitle = false,
  embedded = false,
}: {
  model: SceneSummaryModel;
  /** The title is already the disclosure's own label: keep it for screen readers only. */
  hideTitle?: boolean;
  /** Inside a floating panel: no card of its own. */
  embedded?: boolean;
  /** Sidewalk disclosure of 23.28 and 23.29, shown with the ambient line. */
  ambientNote?: PedestrianNote;
}): ReactElement {
  const t = useT();
  const { selected, camera, scene } = model;
  const Shell = embedded ? PlainSection : Panel;
  return (
    <Shell aria-labelledby="pb-scene-summary-title" className={embedded ? 'text-sm' : 'mt-3'}>
      <h2
        id="pb-scene-summary-title"
        className={hideTitle ? 'sr-only' : 'm-0 mb-3 text-lg font-semibold'}
      >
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
        {model.hiddenByRoadGuard === null ? null : (
          <>
            <dt className="font-medium text-muted">
              {t('playback.sceneSummary.hiddenByRoadGuard')}
            </dt>
            <dd className="m-0">{String(model.hiddenByRoadGuard)}</dd>
          </>
        )}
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
        <dt className="font-medium text-muted">{t('playback.camera.group')}</dt>
        <dd className="m-0">
          {camera.mode === 'follow' && camera.followed !== undefined
            ? t('playback.camera.summary.mode.follow', {
                vehicle: t(`playback.vehicleType.${camera.followed.key}`),
                speed: round(camera.followed.speedMps),
              })
            : camera.mode === 'focus' && camera.focus !== undefined
              ? t('playback.camera.summary.mode.focus', {
                  target: camera.focus.edgeName ?? camera.focus.id,
                })
              : t('playback.camera.summary.mode.free')}
        </dd>
        {model.ambient === null ? null : (
          <>
            <dt className="font-medium text-muted">{t('playback.pedestrians.label')}</dt>
            <dd className="m-0">
              {t('playback.pedestrians.summary', { count: String(model.ambient.count) })}
            </dd>
            {model.ambient.dogs === undefined || model.ambient.dogs === 0 ? null : (
              <dd className="m-0" data-testid="pedestrian-summary-pets">
                {t('playback.scene.ambientPets', { count: String(model.ambient.dogs) })}
              </dd>
            )}
            {ambientNote === null ? null : (
              <dd className="m-0" data-testid="pedestrian-summary-note">
                {t(PEDESTRIAN_NOTE_KEY[ambientNote])}
              </dd>
            )}
          </>
        )}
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
      {scene === undefined ? null : (
        <div className="mt-3 flex flex-col gap-1 text-sm">
          {scene.mode === 'ABSENT' ? null : (
            <>
              <p className="m-0">
                {t('playback.scene.laneSummary', {
                  lanes: String(scene.lanes),
                  intersections: String(scene.junctions),
                })}
              </p>
              <p className="m-0">
                {t('playback.scene.signalizedSummary', {
                  count: String(scene.signalizedJunctions),
                })}
              </p>
              <p className="m-0">
                {scene.mode === 'NO_SIGNALS'
                  ? t('playback.scene.noSignals')
                  : scene.mode === 'STATES' && scene.signalCounts !== null
                    ? t('playback.scene.signalSummary', {
                        red: String(scene.signalCounts.red),
                        yellow: String(scene.signalCounts.yellow),
                        green: String(scene.signalCounts.green),
                        off: String(scene.signalCounts.off),
                        unknown: String(scene.signalCounts.unknown),
                      })
                    : t('playback.scene.signalsUnavailable')}
              </p>
              {scene.mode === 'NO_SIGNALS' ? null : (
                <p className="m-0 text-muted">{t('playback.scene.schematicHeads')}</p>
              )}
            </>
          )}
          {scene.transit === 'noTransitLines' ? (
            <p className="m-0">{t('playback.scene.noTransit')}</p>
          ) : null}
          <p className="m-0 text-muted">{t('playback.scene.simulatedNote')}</p>
        </div>
      )}
      {model.hiddenByRoadGuard !== null && model.hiddenByRoadGuard > 0 ? (
        <p className="mt-3 text-sm text-muted">{t('playback.sceneSummary.hiddenNote')}</p>
      ) : null}
      {model.terrainNote ? (
        <p className="mt-3 text-sm text-muted">{t('playback.terrainNote')}</p>
      ) : null}
      <p className="mt-3 inline-block rounded-md bg-simulated-bg px-3 py-1 text-sm font-medium text-simulated-fg">
        {t('playback.simulatedNote')}
      </p>
    </Shell>
  );
}
