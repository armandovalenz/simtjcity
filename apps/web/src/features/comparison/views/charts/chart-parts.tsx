// Shared pieces of the two Recharts comparison charts. Every color is a design-token class; every
// text element is drawn here as a plain SVG `<text>` with token classes, so no Recharts default text
// color applies. Recharts is imported only under `views/charts/`.
import type { JSX, ReactElement } from 'react';
import { Rectangle, type BarShapeProps, type LabelProps } from 'recharts';
import type { LegendEntry } from './chart-model';

export const FIGURE_CLASS = 'm-0 space-y-3 rounded-lg border border-line bg-raised p-4';
export const FIGCAPTION_CLASS = 'space-y-1';

/** Bars grow from zero: about 600ms, ease-out, with a small stagger between series. */
export const ANIMATION_MS = 600;
export const STAGGER_MS = 80;

export function animationProps(reduced: boolean, order: number) {
  return {
    isAnimationActive: !reduced,
    animationBegin: order * STAGGER_MS,
    animationDuration: ANIMATION_MS,
    animationEasing: 'ease-out',
  } as const;
}

/** A bar from the props Recharts computed, painted with a token class from the chart model. */
export function barRect(p: BarShapeProps, className: string): ReactElement {
  return (
    <Rectangle x={p.x} y={p.y} width={p.width} height={p.height} radius={2} className={className} />
  );
}

/** A vertical guide line at a tick; the zero axis is solid and stronger. */
export function guideLine(strong: boolean) {
  return function GuideLine(p: {
    readonly x1?: number;
    readonly x2?: number;
    readonly y1?: number;
    readonly y2?: number;
  }): JSX.Element {
    return (
      <line
        x1={p.x1}
        x2={p.x2}
        y1={p.y1}
        y2={p.y2}
        className={strong ? 'stroke-line-strong' : 'stroke-line'}
        strokeWidth={strong ? 1.5 : 1}
        strokeDasharray={strong ? undefined : '2 3'}
      />
    );
  };
}

/** The pixel box Recharts hands a LabelList `content` renderer. */
export function labelBox(p: LabelProps): {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly index: number;
} {
  return {
    x: Number(p.x ?? 0),
    y: Number(p.y ?? 0),
    width: Number(p.width ?? 0),
    height: Number(p.height ?? 0),
    index: typeof p.index === 'number' ? p.index : -1,
  };
}

/** Run names for the bars: the candidate number or role, then the run label (HTML, 12px). */
export function ChartLegend({
  entries,
  swatches,
}: {
  readonly entries: readonly LegendEntry[];
  readonly swatches: boolean;
}): ReactElement {
  return (
    <ul className="m-0 flex list-none flex-wrap gap-x-4 gap-y-1 p-0 text-xs text-muted">
      {entries.map((e) => (
        <li key={e.runId} className="flex items-center gap-1.5" data-legend-run={e.runId}>
          {swatches ? <span className={`inline-block size-3 rounded-sm ${e.swatchClass}`} /> : null}
          {e.marker === null ? null : (
            <span className="font-semibold text-on-surface">{e.marker}</span>
          )}
          <span className="font-semibold text-on-surface">{e.name}</span>
          <span>{e.runLabel}</span>
        </li>
      ))}
    </ul>
  );
}
