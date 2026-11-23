// Congestion legend (Requirements 5.2 to 5.4): the metric, its unit and each breakpoint, "No data"
// for the neutral gray, and the simulated-not-observed disclaimer next to it.
import type { ReactElement } from 'react';
import { DEFAULT_CONGESTION_RAMP, type ColorRamp } from '@simtj/playback';
import { useT } from '../../../shared';
import { EDGE_METRIC_UNITS, isEdgeMetricName } from './congestion-layer';

export interface CongestionLegendProps {
  ramp?: ColorRamp;
  /** Inside a floating panel: no card chrome of its own. */
  embedded?: boolean;
}

export function CongestionLegend({
  ramp = DEFAULT_CONGESTION_RAMP,
  embedded = false,
}: CongestionLegendProps): ReactElement {
  const t = useT();
  const unit = isEdgeMetricName(ramp.metric) ? EDGE_METRIC_UNITS[ramp.metric] : '';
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
        {ramp.stops.map((stop) => (
          <li key={stop.value}>
            {/* Inline style kept: the swatch color is the runtime ramp stop. */}
            <span
              aria-hidden="true"
              className="me-1.5 inline-block size-3 rounded-sm border border-line-strong align-middle"
              style={{ background: stop.color }}
            />
            {t('playback.congestion.breakpoint', { value: String(stop.value), unit })}
          </li>
        ))}
        <li>
          {/* Inline style kept: the swatch color is the runtime ramp no-data color. */}
          <span
            aria-hidden="true"
            className="me-1.5 inline-block size-3 rounded-sm border border-line-strong align-middle"
            style={{ background: ramp.noDataColor }}
          />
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
