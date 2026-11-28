// Congestion legend (Requirements 5.2 to 5.4, 28.7): the metric and its unit, four traffic levels
// each with a line-shaped swatch, its name and its range in text (color is never the only carrier
// of a level), "No data", the whole-run note and the simulated-not-observed disclaimer.
import type { ReactElement } from 'react';
import { DEFAULT_CONGESTION_RAMP, type ColorRamp } from '@simtj/playback';
import { useT } from '../../../shared';
import { useOverlayT, type OverlayKey } from '../ui/overlay-catalog';
import { EDGE_METRIC_UNITS, isEdgeMetricName } from './congestion-layer';
export interface CongestionLegendProps {
  ramp?: ColorRamp;
  /** Inside a floating panel: no card chrome of its own. */
  embedded?: boolean;
}
const SWATCH = 'me-2 inline-block h-2 w-6 shrink-0 overflow-hidden rounded-full align-middle';
/** The dark asphalt the ribbons are drawn over: the swatch shows the class tint on it, as the map does. */
export const LEGEND_ASPHALT = '#4A4D52';
export function CongestionLegend({
  ramp = DEFAULT_CONGESTION_RAMP,
  embedded = false,
}: CongestionLegendProps): ReactElement {
  const t = useT();
  const ot = useOverlayT();
  const unit = isEdgeMetricName(ramp.metric) ? EDGE_METRIC_UNITS[ramp.metric] : '';
  const rangeOf = (i: number): string => {
    const from = ramp.levels[i]?.from;
    const to = ramp.levels[i + 1]?.from;
    if (i === 0 && to !== undefined)
      return ot('ui.congestion.range.below', { to: String(to), unit });
    if (to === undefined) return ot('ui.congestion.range.from', { from: String(from), unit });
    return ot('ui.congestion.range.between', { from: String(from), to: String(to), unit });
  };
  return (
    <section
      aria-labelledby="pb-congestion-legend-title"
      className={
        embedded
          ? 'text-xs text-on-map-overlay'
          : 'mt-2 max-w-64 rounded-md border border-map-overlay-line bg-map-overlay p-3 text-xs text-on-map-overlay shadow-overlay'
      }
    >
      <h3 id="pb-congestion-legend-title" className="m-0 mb-2 text-sm font-semibold">
        {t('playback.congestion.legend', { metric: t('playback.congestion.metric'), unit })}
      </h3>
      <ul className="m-0 list-none space-y-1 p-0">
        {ramp.levels.map((level, i) => (
          <li key={level.id} className="flex items-center" data-level={level.id}>
            {/* Inline style kept: the swatch color and opacity are the runtime level values. */}
            <span aria-hidden="true" className={SWATCH} style={{ background: LEGEND_ASPHALT }}>
              <span
                data-swatch="level"
                className="block h-full w-full"
                style={{ background: level.color, opacity: level.opacity }}
              />
            </span>
            <span className="font-medium">
              {ot(`ui.congestion.level.${level.id}` as OverlayKey)}
            </span>
            <span className="ms-1 text-muted">{rangeOf(i)}</span>
          </li>
        ))}
        <li className="flex items-center" data-level="no-data">
          {/* Inline style kept: the swatch color is the runtime no-data color. */}
          <span aria-hidden="true" className={SWATCH} style={{ background: LEGEND_ASPHALT }}>
            <span
              data-swatch="no-data"
              className="block h-full w-full"
              style={{ background: ramp.noDataColor, opacity: ramp.noDataOpacity }}
            />
          </span>
          {t('playback.congestion.noData')}
        </li>
      </ul>
      <p className="mt-2 text-muted">{t('playback.congestion.wholeRun')}</p>
      <p className="mt-1 rounded-sm bg-simulated-bg px-2 py-1 font-medium text-simulated-fg">
        {t('playback.congestion.disclaimer')}
      </p>
    </section>
  );
}
