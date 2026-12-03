// Diverging bar chart of the stored `deltaPercent` values (Requirements 18.5, 18.7, 18.8), drawn
// with Recharts at real pixel size: 12px text that does not scale with the container. Colors are
// token classes on the bar shapes and the guide lines. The plot is `aria-hidden` and has no focusable
// element (`accessibilityLayer={false}`, no Tooltip); the Comparison_Table is the accessible
// equivalent, and the note says so. Every bar is labeled with its percent text and outcome text;
// color only adds to that text. A null percent draws no bar, only its n/a text at the zero axis.
import type { ReactElement } from 'react';
import {
  Bar,
  BarChart,
  LabelList,
  ReferenceLine,
  ResponsiveContainer,
  XAxis,
  YAxis,
  type BarShapeProps,
  type LabelProps,
  type XAxisTickContentProps,
  type YAxisTickContentProps,
} from 'recharts';
import { useT } from '../../../../shared';
import {
  PERCENT_LAYOUT,
  type PercentBar,
  type PercentChartModel,
  type PercentRow,
} from './chart-model';
import {
  ChartLegend,
  FIGCAPTION_CLASS,
  FIGURE_CLASS,
  animationProps,
  barRect,
  guideLine,
  labelBox,
} from './chart-parts';
import { useReducedMotion } from './use-reduced-motion';

/** Width Recharts lays out before it can measure (and the width unit tests render at). */
const INITIAL_WIDTH = 640;
const LINE_HEIGHT = 14;

const barOf = (row: PercentRow | undefined, runId: string): PercentBar | undefined =>
  row?.bars.find((b) => b.candidateRunId === runId);

export function PercentChart({ model }: { readonly model: PercentChartModel }): ReactElement {
  const t = useT();
  const reduced = useReducedMotion();
  const L = PERCENT_LAYOUT;

  const xTick = (p: XAxisTickContentProps): ReactElement => {
    const text = model.ticks[p.index]?.text ?? '';
    return (
      <text x={p.x} y={p.y} textAnchor="middle" className="fill-muted text-xs">
        {text}
      </text>
    );
  };

  const rowTick = (p: YAxisTickContentProps): ReactElement => {
    const row = model.rows[p.index];
    if (row === undefined) return <g />;
    const lines = row.showDirection ? [...row.nameLines, row.directionText] : row.nameLines;
    const first = (1 - lines.length) * (LINE_HEIGHT / 2);
    return (
      <text x={0} y={Number(p.y)} className="text-xs">
        {lines.map((line, i) => (
          <tspan
            key={`${row.metric}-${String(i)}`}
            x={0}
            dy={i === 0 ? first + 4 : LINE_HEIGHT}
            className={
              row.showDirection && i === lines.length - 1
                ? 'fill-muted'
                : 'fill-on-surface font-semibold'
            }
          >
            {line}
          </tspan>
        ))}
      </text>
    );
  };

  return (
    <figure className={FIGURE_CLASS} data-chart="percent">
      <figcaption className={FIGCAPTION_CLASS}>
        <h3 className="m-0 text-base">{t('comparison.chart.percentHeading')}</h3>
        <p className="m-0 text-sm text-muted">{t('comparison.chart.percentNote')}</p>
      </figcaption>
      <div aria-hidden="true" className="space-y-2">
        {model.showRunLabels ? <ChartLegend entries={model.legend} swatches={false} /> : null}
        <ResponsiveContainer
          width="100%"
          height={model.height}
          initialDimension={{ width: INITIAL_WIDTH, height: model.height }}
        >
          <BarChart
            data={[...model.rows]}
            layout="vertical"
            accessibilityLayer={false}
            margin={{ top: 0, right: 0, bottom: L.bottom, left: 0 }}
            barSize={L.barSize}
            barGap={4}
          >
            <XAxis
              type="number"
              orientation="top"
              domain={[model.domain[0], model.domain[1]]}
              ticks={model.ticks.map((tick) => tick.value)}
              interval={0}
              allowDataOverflow
              height={L.axisHeight}
              padding={{ left: model.labelSpace.left, right: model.labelSpace.right }}
              axisLine={false}
              tickLine={false}
              tick={xTick}
            />
            <YAxis
              type="category"
              dataKey="metric"
              width={L.axisWidth}
              interval={0}
              axisLine={false}
              tickLine={false}
              tick={rowTick}
            />
            {model.ticks.map((tick) => (
              <ReferenceLine
                key={`guide-${String(tick.value)}`}
                x={tick.value}
                shape={guideLine(tick.value === 0)}
              />
            ))}
            {model.legend.map((candidate, i) => (
              <Bar
                key={candidate.runId}
                dataKey={(row: PercentRow) => barOf(row, candidate.runId)?.plotValue ?? 0}
                shape={(p: BarShapeProps) => {
                  const bar = barOf(model.rows[p.index], candidate.runId);
                  return bar?.drawn === true ? barRect(p, bar.fillClass) : <g />;
                }}
                {...animationProps(reduced, i)}
              >
                <LabelList
                  content={(p: LabelProps) => {
                    const box = labelBox(p);
                    const bar = barOf(model.rows[box.index], candidate.runId);
                    if (bar === undefined) return <g />;
                    const left = box.width < 0;
                    const end = box.x + box.width;
                    return (
                      <text
                        x={left ? end - 6 : end + 6}
                        y={box.y + box.height / 2}
                        dy="0.35em"
                        textAnchor={left ? 'end' : 'start'}
                        className="fill-on-surface text-xs"
                        data-bar-label=""
                      >
                        {bar.labelText}
                      </text>
                    );
                  }}
                />
              </Bar>
            ))}
          </BarChart>
        </ResponsiveContainer>
      </div>
    </figure>
  );
}
