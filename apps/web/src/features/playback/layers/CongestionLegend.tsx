// Congestion legend (Requirements 5.2 to 5.4): the metric, its unit and each breakpoint, "No data"
// for the neutral gray, and the simulated-not-observed disclaimer next to it.
import type { ReactElement } from 'react';
import { DEFAULT_CONGESTION_RAMP, type ColorRamp } from '@simtj/playback';
import { useT } from '../../../shared';
import { EDGE_METRIC_UNITS, isEdgeMetricName } from './congestion-layer';

export interface CongestionLegendProps {
  ramp?: ColorRamp;
}

export function CongestionLegend({
  ramp = DEFAULT_CONGESTION_RAMP,
}: CongestionLegendProps): ReactElement {
  const t = useT();
  const unit = isEdgeMetricName(ramp.metric) ? EDGE_METRIC_UNITS[ramp.metric] : '';
  return (
    <section aria-labelledby="pb-congestion-legend-title">
      <h3 id="pb-congestion-legend-title">
        {t('playback.congestion.legend', { metric: t('playback.congestion.metric'), unit })}
      </h3>
      <ul>
        {ramp.stops.map((stop) => (
          <li key={stop.value}>
            <span
              aria-hidden="true"
              style={{
                display: 'inline-block',
                width: 12,
                height: 12,
                background: stop.color,
                marginInlineEnd: 6,
              }}
            />
            {t('playback.congestion.breakpoint', { value: String(stop.value), unit })}
          </li>
        ))}
        <li>
          <span
            aria-hidden="true"
            style={{
              display: 'inline-block',
              width: 12,
              height: 12,
              background: ramp.noDataColor,
              marginInlineEnd: 6,
            }}
          />
          {t('playback.congestion.noData')}
        </li>
      </ul>
      <p>{t('playback.congestion.wholeRun')}</p>
      <p>{t('playback.congestion.disclaimer')}</p>
    </section>
  );
}
