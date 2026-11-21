// ReplayLegend (task 31.3, Requirements 17.10 to 17.12): a list with one item per vehicle class that
// has a visible vehicle: an inline drawing of its icon, a text label and its count, so no information
// rests on color alone. The counts come from the same pass as the layer, so they sum to the visible
// vehicles. It refreshes at 1 Hz and is not a live region.
import { useEffect, useMemo, useState, type ReactElement } from 'react';
import { ICON_CLASSES, legendEntries, type IconClass } from '@simtj/playback';
import { useT } from '../../../shared';
import { useReplayT, type ReplayKey } from '../replay/replay-catalog';
import { useReplaySessionInternal } from '../replay/ReplaySessionProvider';
import { ICON_CLASS_COLORS } from './constants-2d';
import type { ReplayStats } from './vehicle-layer-2d';
import { iconMask, maskRects } from './vehicle-icons';

const LABEL_KEY: Readonly<Record<IconClass, ReplayKey>> = {
  car: 'legend.car',
  truck: 'legend.truck',
  bus: 'legend.bus',
  generic: 'legend.generic',
};

function IconDrawing({ iconClass }: { iconClass: IconClass }): ReactElement {
  const mask = useMemo(() => iconMask(iconClass), [iconClass]);
  const rects = useMemo(() => maskRects(mask), [mask]);
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      width={24}
      height={24}
      viewBox={`0 0 ${String(mask.width)} ${String(mask.height)}`}
      className="shrink-0"
      fill={ICON_CLASS_COLORS[iconClass]}
      stroke="currentColor"
      strokeWidth={0}
    >
      {rects.map((r) => (
        <rect key={`${String(r.y)}-${String(r.x)}`} x={r.x} y={r.y} width={r.width} height={1.05} />
      ))}
    </svg>
  );
}

export function ReplayLegend(): ReactElement {
  const t = useT();
  const rt = useReplayT();
  const { statsSource, deps, view } = useReplaySessionInternal();
  const [stats, setStats] = useState<ReplayStats | null>(null);
  useEffect(() => {
    const read = (): void => {
      setStats((previous) => {
        const next = statsSource.current?.() ?? null;
        if (
          previous !== null &&
          next !== null &&
          previous.shown === next.shown &&
          previous.total === next.total &&
          ICON_CLASSES.every((c) => previous.counts.get(c) === next.counts.get(c))
        ) {
          return previous;
        }
        return next;
      });
    };
    read();
    return deps.every(read, 1000);
  }, [statsSource, deps, view.replayable]);
  if (!view.replayable || stats === null) return <></>;
  const entries = legendEntries(stats.counts);
  return (
    <section
      aria-labelledby="pb2d-legend-title"
      className="rounded-lg border border-line bg-raised p-3 text-sm text-on-surface"
    >
      <h2 id="pb2d-legend-title" className="m-0 mb-2 text-sm font-semibold">
        {rt('legend.title')}
      </h2>
      <ul className="m-0 flex list-none flex-col gap-1 p-0">
        {entries.map((e) => (
          <li key={e.iconClass} className="flex items-center gap-2">
            <IconDrawing iconClass={e.iconClass} />
            <span>{rt(LABEL_KEY[e.iconClass])}</span>
            <span className="ml-auto font-mono tabular-nums text-muted">
              {rt('legend.count', { count: String(e.count) })}
            </span>
          </li>
        ))}
      </ul>
      {stats.shown < stats.total ? (
        <p className="m-0 mt-2 text-muted">
          {t('playback.showingReduced', { n: String(stats.shown), m: String(stats.total) })}
        </p>
      ) : null}
    </section>
  );
}
