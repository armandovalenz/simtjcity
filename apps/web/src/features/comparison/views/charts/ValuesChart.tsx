// Paired values chart (Requirements 18.6 to 18.8): small multiples in a grid, one compact card per
// D-02 metric, each with its own 0-based domain, drawn with Recharts at real pixel size. One
// horizontal bar for the baseline and one per candidate, each labeled with its role (or candidate
// number) and the stored value with its unit; the legend line names the runs. The cards are
// `aria-hidden` with no focusable element; the Comparison_Table is the accessible equivalent, and
// the note says so.
import type { ReactElement } from 'react';
import {
  Bar,
  BarChart,
  LabelList,
  ResponsiveContainer,
  XAxis,
  YAxis,
  type BarShapeProps,
  type LabelProps,
} from 'recharts';
import { useT } from '../../../../shared';
import { VALUES_LAYOUT, type ValuesChartModel } from './chart-model';
import {
  ChartLegend,
  FIGCAPTION_CLASS,
  FIGURE_CLASS,
  animationProps,
  barRect,
  labelBox,
} from './chart-parts';
import { useReducedMotion } from './use-reduced-motion';

/** Width Recharts lays out before it can measure (and the width unit tests render at). */
const INITIAL_WIDTH = 200;

export function ValuesChart({ model }: { readonly model: ValuesChartModel }): ReactElement {
  const t = useT();
  const reduced = useReducedMotion();
  const L = VALUES_LAYOUT;
  return (
    <figure className={FIGURE_CLASS} data-chart="values">
      <figcaption className={FIGCAPTION_CLASS}>
        <h3 className="m-0 text-base">{t('comparison.chart.valuesHeading')}</h3>
        <p className="m-0 text-sm text-muted">{t('comparison.chart.valuesNote')}</p>
      </figcaption>
      <div aria-hidden="true" className="space-y-3">
        <ChartLegend entries={model.legend} swatches />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {model.panels.map((panel, order) => (
            <div
              key={panel.metric}
              className="min-w-0 rounded-md border border-line bg-surface p-3"
              data-values-panel={panel.metric}
            >
              <p className="m-0 text-xs font-semibold text-on-surface">{panel.metricLabel}</p>
              <p className="m-0 text-xs text-muted">{panel.directionText}</p>
              <ResponsiveContainer
                width="100%"
                height={panel.height}
                initialDimension={{ width: INITIAL_WIDTH, height: panel.height }}
              >
                <BarChart
                  data={[...panel.bars]}
                  layout="vertical"
                  accessibilityLayer={false}
                  margin={{ top: L.top, right: 0, bottom: L.bottom, left: 0 }}
                  barSize={L.barSize}
                >
                  <XAxis type="number" domain={[0, panel.max]} allowDataOverflow hide />
                  <YAxis type="category" dataKey="runId" hide />
                  <Bar
                    dataKey="value"
                    shape={(p: BarShapeProps) => {
                      const bar = panel.bars[p.index];
                      return bar !== undefined && p.width > 0 ? barRect(p, bar.fillClass) : <g />;
                    }}
                    {...animationProps(reduced, order)}
                  >
                    <LabelList
                      content={(p: LabelProps) => {
                        const box = labelBox(p);
                        const bar = panel.bars[box.index];
                        if (bar === undefined) return <g />;
                        return (
                          <text
                            x={box.x}
                            y={box.y - 4}
                            className="fill-on-surface text-xs"
                            data-bar-label=""
                          >
                            {bar.labelText}
                          </text>
                        );
                      }}
                    />
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          ))}
        </div>
      </div>
    </figure>
  );
}
