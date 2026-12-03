// Diverging bar chart of the stored `deltaPercent` values (Requirements 18.5, 18.7, 18.8). Hand-built
// SVG: geometry in attributes, colors in `fill-*`/`stroke-*` classes over the theme tokens. The SVG
// is `aria-hidden`; the Comparison_Table is the accessible equivalent, and the note says so. Every
// bar is labeled with its percent text and its outcome text; color only adds to that text.
import type { DeltaEntry } from '@simtj/contracts';
import type { ReactElement } from 'react';
import { useT } from '../../../../shared';
import { PERCENT_LAYOUT, type PercentChartModel } from './chart-model';

const BAR_CLASS: Readonly<Record<DeltaEntry['outcome'], string>> = {
  IMPROVED: 'fill-on-success-container',
  REGRESSED: 'fill-danger',
  UNCHANGED: 'fill-muted',
};

export const FIGURE_CLASS = 'm-0 space-y-3 rounded-lg border border-line bg-raised p-4';
export const FIGCAPTION_CLASS = 'space-y-1';

export function PercentChart({ model }: { readonly model: PercentChartModel }): ReactElement {
  const t = useT();
  const L = PERCENT_LAYOUT;
  const last = model.ticks.length - 1;
  const labelled = model.showRunLabels;
  return (
    <figure className={FIGURE_CLASS} data-chart="percent">
      <figcaption className={FIGCAPTION_CLASS}>
        <h3 className="m-0 text-base">{t('comparison.chart.percentHeading')}</h3>
        <p className="m-0 text-sm text-muted">{t('comparison.chart.percentNote')}</p>
      </figcaption>
      <svg
        aria-hidden="true"
        viewBox={`0 0 ${String(L.width)} ${String(model.height)}`}
        className="block h-auto w-full"
      >
        {model.ticks.map((tick, i) => (
          <g key={`tick-${String(i)}`}>
            <line
              x1={tick.x}
              x2={tick.x}
              y1={L.axisHeight - 6}
              y2={model.height}
              className={i === 2 ? 'stroke-line-strong' : 'stroke-line'}
              strokeWidth={i === 2 ? 1.5 : 1}
              strokeDasharray={i === 2 ? undefined : '2 3'}
            />
            <text
              x={tick.x}
              y={12}
              textAnchor={i === 0 ? 'start' : i === last ? 'end' : 'middle'}
              className="fill-muted text-[11px]"
            >
              {tick.text}
            </text>
          </g>
        ))}
        {model.rows.map((row) => (
          <g key={row.metric}>
            <text x={0} y={row.y + 14} className="fill-on-surface text-[13px] font-semibold">
              {row.metricLabel}
            </text>
            <text x={0} y={row.y + 30} className="fill-muted text-[11px]">
              {row.directionText}
            </text>
            {row.bars.map((bar) => {
              const barY = labelled ? bar.y + 14 : bar.y + 4;
              const textY = labelled ? bar.y + 24 : bar.y + 15;
              return (
                <g key={bar.candidateRunId}>
                  {labelled ? (
                    <text x={L.plotLeft} y={bar.y + 10} className="fill-muted text-[10px]">
                      {bar.runLabel}
                    </text>
                  ) : null}
                  {bar.bar === null ? null : (
                    <rect
                      x={bar.bar.x}
                      y={barY}
                      width={bar.bar.width}
                      height={labelled ? 12 : 14}
                      rx={2}
                      className={BAR_CLASS[bar.outcome]}
                    />
                  )}
                  <text
                    x={bar.textX}
                    y={textY}
                    textAnchor={bar.textAnchor}
                    className="fill-on-surface text-[11px]"
                  >
                    {bar.percentText}
                    <tspan dx={8} className="font-semibold">
                      {bar.outcomeText}
                    </tspan>
                  </text>
                </g>
              );
            })}
          </g>
        ))}
      </svg>
    </figure>
  );
}
