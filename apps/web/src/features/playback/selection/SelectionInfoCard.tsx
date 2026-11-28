// SelectionInfoCard: the card for the active selected item, plus the polite live region that says
// what changed. Every field comes from `describeItem` (roads artifact, network geometry, whole-run
// edge metrics); a field the data does not carry is not shown, and the congestion line is labeled
// as a simulated whole-run average. The live region is always mounted, outside any collapsible
// panel, so an announcement is never lost to a hidden element.
import { useId, type ReactElement } from 'react';
import { cx } from '../../../shared';
import type { EdgeMetrics } from '../session/edge-metrics';
import { MAP_CARD } from '../ui/classes';
import { useOverlayT, type OverlayKey } from '../ui/overlay-catalog';
import { useSelectionT, type SelectionKey } from './selection-catalog';
import type { SelectionEvent } from './selection-controller';
import { labelOf, type SelectionIndex } from './selection-index';
import { describeItem } from './selection-info';
import { MAX_SELECTED_PER_KIND } from './selection-model';
import { useSelectionSnapshot } from './SelectionPanel';
import type { SelectionController } from './selection-controller';

const round2 = (n: number): string => String(Math.round(n * 100) / 100);

export interface SelectionInfoCardProps {
  controller: SelectionController;
  /** Whole-run edge metrics of the run; `null` when it has none. */
  edgeMetrics: EdgeMetrics | null;
  className?: string;
}

export function SelectionInfoCard({
  controller,
  edgeMetrics,
  className,
}: SelectionInfoCardProps): ReactElement {
  const st = useSelectionT();
  const ot = useOverlayT();
  const titleId = useId();
  const snap = useSelectionSnapshot(controller);
  const model = describeItem(snap.index, snap.active, edgeMetrics);
  const kind = (k: 'edge' | 'junction' | 'signal'): string => st(`selection.kind.${k}`);
  const announcement = snap.event === null ? '' : announceText(snap.event.event, snap.index);
  function announceText(event: SelectionEvent, index: SelectionIndex): string {
    switch (event.type) {
      case 'selected':
        return st('selection.announce.selected', {
          kind: kind(event.item.kind),
          label: labelOf(index, event.item),
        });
      case 'added':
        return st('selection.announce.added', {
          kind: kind(event.item.kind),
          label: labelOf(index, event.item),
          total: String(event.total),
        });
      case 'removed':
        return st('selection.announce.removed', {
          kind: kind(event.item.kind),
          label: labelOf(index, event.item),
          total: String(event.total),
        });
      case 'cleared':
        return st('selection.announce.cleared');
      case 'capped':
        return st('selection.announce.capped', { max: String(MAX_SELECTED_PER_KIND) });
    }
  }
  return (
    <>
      <p role="status" aria-live="polite" data-testid="selection-live" className="sr-only">
        {announcement}
      </p>
      {model === null ? null : (
        <section
          aria-labelledby={titleId}
          data-testid="selection-info-card"
          data-kind={model.kind}
          className={cx(
            MAP_CARD,
            'pointer-events-auto flex w-72 max-w-full flex-col gap-1 p-3 text-sm',
            className,
          )}
        >
          <h3 id={titleId} className="m-0 text-sm font-medium">
            {st(`selection.card.title.${model.kind}` as SelectionKey)}
          </h3>
          {model.kind === 'edge' ? (
            <>
              <p className="m-0 font-medium">{model.name ?? st('selection.card.unnamed')}</p>
              <p className="m-0 font-mono text-xs">{st('selection.card.id', { id: model.id })}</p>
              {model.laneCount === null ? null : (
                <p className="m-0">
                  {st('selection.card.lanes', { count: String(model.laneCount) })}
                </p>
              )}
              <p className="m-0">
                {st('selection.card.length', { meters: String(Math.round(model.lengthMeters)) })}
              </p>
              {model.congestion.status === 'level' ? (
                <p className="m-0">
                  {st('selection.card.congestion', {
                    level: ot(`ui.congestion.level.${model.congestion.levelId}` as OverlayKey),
                    value: round2(model.congestion.occupancyPercent),
                  })}
                </p>
              ) : (
                <p className="m-0">
                  {st(
                    model.congestion.status === 'noData'
                      ? 'selection.card.congestionNoData'
                      : 'selection.card.congestionUnavailable',
                  )}
                </p>
              )}
              <p className="m-0 text-xs text-muted">{st('selection.card.simulated')}</p>
            </>
          ) : null}
          {model.kind === 'junction' ? (
            <>
              <p className="m-0 font-mono text-xs">{st('selection.card.id', { id: model.id })}</p>
              {model.signalId !== null ? (
                <p className="m-0">{st('selection.card.junctionSignal', { id: model.signalId })}</p>
              ) : model.signalized === false ? (
                <p className="m-0">{st('selection.card.junctionNoSignal')}</p>
              ) : null}
              {model.connected.length === 0 ? (
                <p className="m-0">{st('selection.card.connectedNone')}</p>
              ) : (
                <>
                  <p className="m-0 font-medium">
                    {st('selection.card.connected', { count: String(model.connected.length) })}
                  </p>
                  <ul className="m-0 max-h-32 list-disc overflow-y-auto ps-5">
                    {model.connected.map((e) => (
                      <li key={e.id} className="break-words">
                        {e.name ?? e.id}
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </>
          ) : null}
          {model.kind === 'signal' ? (
            <>
              <p className="m-0 font-mono text-xs">{st('selection.card.id', { id: model.id })}</p>
              {model.junctionIds.length === 0 ? null : (
                <p className="m-0 break-words">
                  {st('selection.card.signalJunctions', { ids: model.junctionIds.join(', ') })}
                </p>
              )}
              {model.linkCount === null ? null : (
                <p className="m-0">
                  {st('selection.card.signalLinks', { count: String(model.linkCount) })}
                </p>
              )}
              <p className="m-0 text-xs text-muted">{st('selection.card.signalProgram')}</p>
            </>
          ) : null}
        </section>
      )}
    </>
  );
}
