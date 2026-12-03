// Paired values chart (Requirements 18.6 to 18.8): small multiples, one per D-02 metric, each with
// its own scale from 0, with a horizontal bar for the baseline and each candidate labeled with the
// run label and the stored value with its unit. The SVGs are `aria-hidden`; the Comparison_Table is
// the accessible equivalent, and the note says so.
import type { ReactElement } from 'react';
import { useT } from '../../../../shared';
import { VALUES_LAYOUT, type ValuesPanel } from './chart-model';
import { FIGCAPTION_CLASS, FIGURE_CLASS } from './PercentChart';

export function ValuesChart({ panels }: { readonly panels: readonly ValuesPanel[] }): ReactElement {
  const t = useT();
  const L = VALUES_LAYOUT;
  return (
    <figure className={FIGURE_CLASS} data-chart="values">
      <figcaption className={FIGCAPTION_CLASS}>
        <h3 className="m-0 text-base">{t('comparison.chart.valuesHeading')}</h3>
        <p className="m-0 text-sm text-muted">{t('comparison.chart.valuesNote')}</p>
      </figcaption>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {panels.map((panel) => (
          <div key={panel.metric} className="rounded-md border border-line bg-surface p-3">
            <svg
              aria-hidden="true"
              viewBox={`0 0 ${String(L.width)} ${String(panel.height)}`}
              className="block h-auto w-full"
            >
              <text x={0} y={14} className="fill-on-surface text-[13px] font-semibold">
                {panel.metricLabel}
              </text>
              <text x={0} y={30} className="fill-muted text-[11px]">
                {panel.directionText}
              </text>
              {panel.bars.map((bar) => (
                <g key={bar.runId}>
                  <text x={0} y={bar.y + 10} className="fill-on-surface text-[11px]">
                    <tspan className="font-semibold">
                      {bar.role === 'BASELINE'
                        ? t('comparison.runs.baseline')
                        : t('comparison.runs.candidate')}
                    </tspan>
                    <tspan dx={6}>{bar.runLabel}</tspan>
                  </text>
                  <rect
                    x={bar.bar.x}
                    y={bar.y + 14}
                    width={bar.bar.width}
                    height={12}
                    rx={2}
                    className={bar.role === 'BASELINE' ? 'fill-line-strong' : 'fill-primary'}
                  />
                  <text x={bar.textX} y={bar.y + 24} className="fill-on-surface text-[11px]">
                    {bar.valueText}
                  </text>
                </g>
              ))}
            </svg>
          </div>
        ))}
      </div>
    </figure>
  );
}
