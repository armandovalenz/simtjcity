// SelectionInfoCard: the card for the active selected item, plus the polite live region that says
// what changed. Every field comes from `describeItem` (roads artifact, network geometry, whole-run
// edge metrics); a field the data does not carry is not shown, and the congestion line is labeled
// as a simulated whole-run average. The live region is always mounted, outside any collapsible
// panel, so an announcement is never lost to a hidden element.
//
// The card leads with what a person reads (street names, counts) and keeps raw network ids in a
// closed "Technical details" disclosure. It can be docked to a one-line chip (in `dockSlot`, a map
// corner, when the view gives one) and expanded again; the docked state is plain React state, so it
// lasts while this card stays mounted and the user selects other items. Close and Escape clear the
// selection, like Escape on the map.
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type KeyboardEvent,
  type ReactElement,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { Icon, Tooltip, cx, useLocale, type IconName } from '../../../shared';
import type { EdgeMetrics } from '../session/edge-metrics';
import { MAP_CARD } from '../ui/classes';
import { useOverlayT, type OverlayKey } from '../ui/overlay-catalog';
import { useSelectionT, type SelectionKey } from './selection-catalog';
import type { SelectionController, SelectionEvent } from './selection-controller';
import { labelOf, type SelectionIndex } from './selection-index';
import { describeItem, type InfoModel } from './selection-info';
import { MAX_SELECTED_PER_KIND } from './selection-model';
import { useSelectionSnapshot } from './SelectionPanel';

const round2 = (n: number): string => String(Math.round(n * 100) / 100);

/** The default clipboard writer; rejects where the Clipboard API is missing or not allowed. */
function writeClipboard(text: string): Promise<void> {
  // Typed as always present, but missing outside a secure context (and in jsdom).
  const clipboard: Clipboard | undefined = (globalThis.navigator as Navigator | undefined)
    ?.clipboard;
  if (clipboard === undefined) return Promise.reject(new Error('clipboard unavailable'));
  return clipboard.writeText(text);
}

type PluralBase =
  | 'selection.card.segments'
  | 'selection.card.unnamedSegments'
  | 'selection.card.intersections'
  | 'selection.card.signalControls'
  | 'selection.card.signalUnnamed'
  | 'selection.card.signalHeads';

export interface SelectionInfoCardProps {
  controller: SelectionController;
  /** Whole-run edge metrics of the run; `null` when it has none. */
  edgeMetrics: EdgeMetrics | null;
  className?: string;
  /** Where the docked chip is drawn (a map corner). Without one it stays where the card was. */
  dockSlot?: HTMLElement | null;
  /** Called after Close or Escape cleared the selection, to put keyboard focus back (the map). */
  onClosed?: () => void;
  /** Test seam: writes the text to the clipboard. */
  copyText?: (text: string) => Promise<void>;
}

export function SelectionInfoCard({
  controller,
  edgeMetrics,
  className,
  dockSlot = null,
  onClosed,
  copyText = writeClipboard,
}: SelectionInfoCardProps): ReactElement {
  const st = useSelectionT();
  const ot = useOverlayT();
  const [locale] = useLocale();
  const titleId = useId();
  const bodyId = useId();
  const snap = useSelectionSnapshot(controller);
  const model = describeItem(snap.index, snap.active, edgeMetrics);
  const [docked, setDocked] = useState(false);
  // A message of this card (dock, copy) shown in the live region until the selection changes again.
  const [local, setLocal] = useState<{ text: string; afterSeq: number } | null>(null);
  const seq = snap.event?.seq ?? 0;
  const rootRef = useRef<HTMLElement | null>(null);
  const refocusToggle = useRef(false);
  const names = useMemo(() => new Intl.ListFormat(locale, { type: 'conjunction' }), [locale]);
  const kind = (k: 'edge' | 'junction' | 'signal'): string => st(`selection.kind.${k}`);
  const plural = (base: PluralBase, count: number): string =>
    st(`${base}.${count === 1 ? 'one' : 'other'}` as SelectionKey, { count: String(count) });

  // Docking moves the chip to another element, so the toggle is a new node: give it focus back.
  useEffect(() => {
    if (!refocusToggle.current) return;
    refocusToggle.current = false;
    rootRef.current?.querySelector<HTMLElement>('[data-selection-toggle]')?.focus();
  }, [docked]);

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
  const announcement =
    local !== null && local.afterSeq === seq
      ? local.text
      : snap.event === null
        ? ''
        : announceText(snap.event.event, snap.index);
  const say = (text: string): void => {
    setLocal({ text, afterSeq: seq });
  };

  const toggle = (): void => {
    const next = !docked;
    refocusToggle.current = true;
    setDocked(next);
    say(st(next ? 'selection.announce.collapsed' : 'selection.announce.expanded'));
  };
  const close = (): void => {
    controller.clear();
    onClosed?.();
  };
  const onKeyDown = (e: KeyboardEvent<HTMLElement>): void => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    close();
  };
  const copy = (id: string): void => {
    copyText(id).then(
      () => {
        say(st('selection.announce.copied'));
      },
      () => {
        say(st('selection.announce.copyFailed'));
      },
    );
  };

  const live = (
    <p role="status" aria-live="polite" data-testid="selection-live" className="sr-only">
      {announcement}
    </p>
  );
  if (model === null) return live;

  const kindTitle = st(`selection.card.kindTitle.${model.kind}` as SelectionKey);
  const summary = summaryOf(model);
  const chipText =
    summary === null ? kindTitle : st('selection.card.chip', { kind: kindTitle, summary });
  function summaryOf(m: InfoModel): string | null {
    switch (m.kind) {
      case 'edge':
        return (
          m.name ?? st('selection.card.meters', { meters: String(Math.round(m.lengthMeters)) })
        );
      case 'junction':
        if (m.streetNames.length > 0) return names.format(m.streetNames);
        return m.connected.length > 0
          ? plural('selection.card.segments', m.connected.length)
          : null;
      case 'signal':
        return m.junctionIds.length > 0
          ? plural('selection.card.intersections', m.junctionIds.length)
          : null;
    }
  }

  const buttons = (
    <>
      <CardButton
        icon={docked ? 'chevron-down' : 'chevron-up'}
        label={st(docked ? 'selection.card.expand' : 'selection.card.collapse')}
        compact={docked}
        aria-expanded={!docked}
        {...(docked ? {} : { 'aria-controls': bodyId })}
        data-selection-toggle=""
        data-testid="selection-card-toggle"
        onClick={toggle}
      />
      <CardButton
        icon="x"
        label={st('selection.card.close')}
        compact={docked}
        data-testid="selection-card-close"
        onClick={close}
      />
    </>
  );

  if (docked) {
    const chip = (
      <section
        ref={rootRef}
        aria-labelledby={titleId}
        data-testid="selection-info-card"
        data-kind={model.kind}
        data-docked="true"
        onKeyDown={onKeyDown}
        className={cx(
          MAP_CARD,
          // One line, short enough to sit beside the chips above the panel toggles (top-3 to top-12).
          'pointer-events-auto flex max-w-full min-w-0 items-center gap-1 py-0.5 ps-3 pe-0.5 text-sm',
          dockSlot === null ? className : undefined,
        )}
      >
        <h3
          id={titleId}
          title={chipText}
          className="m-0 min-w-0 flex-1 truncate text-sm font-medium"
        >
          {chipText}
        </h3>
        {buttons}
      </section>
    );
    return (
      <>
        {live}
        {dockSlot === null ? chip : createPortal(chip, dockSlot)}
      </>
    );
  }

  return (
    <>
      {live}
      <section
        ref={rootRef}
        aria-labelledby={titleId}
        data-testid="selection-info-card"
        data-kind={model.kind}
        data-docked="false"
        onKeyDown={onKeyDown}
        className={cx(
          MAP_CARD,
          'pointer-events-auto flex min-h-0 w-72 max-w-full flex-col gap-1 p-3 text-sm',
          className,
        )}
      >
        <div className="flex shrink-0 items-start gap-1">
          <h3 id={titleId} className="m-0 min-w-0 flex-1 self-center text-sm font-medium">
            {st(`selection.card.title.${model.kind}` as SelectionKey)}
          </h3>
          {buttons}
        </div>
        <div
          id={bodyId}
          data-testid="selection-card-body"
          className="flex min-h-0 min-w-0 flex-col gap-1 overflow-y-auto overscroll-contain"
        >
          {model.kind === 'edge' ? (
            <>
              <p className="m-0 font-medium break-words">
                {model.name ?? st('selection.card.unnamed')}
              </p>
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
              <TechnicalDetails title={st('selection.card.technical')}>
                <IdRow label={st('selection.card.tech.id')} id={model.id} onCopy={copy} st={st} />
              </TechnicalDetails>
            </>
          ) : null}
          {model.kind === 'junction' ? (
            <>
              {model.streetNames.length === 0 ? null : (
                <p className="m-0 font-medium break-words">{names.format(model.streetNames)}</p>
              )}
              {model.signalId !== null ? (
                <p className="m-0">{st('selection.card.junctionSignalYes')}</p>
              ) : model.signalized === false ? (
                <p className="m-0">{st('selection.card.junctionNoSignal')}</p>
              ) : null}
              {model.connected.length === 0 ? (
                <p className="m-0">{st('selection.card.connectedNone')}</p>
              ) : (
                <p className="m-0">
                  {st('selection.card.connected', { count: String(model.connected.length) })}
                  {unnamedCount(model.connected) === 0
                    ? null
                    : ` · ${plural('selection.card.unnamedSegments', unnamedCount(model.connected))}`}
                </p>
              )}
              <TechnicalDetails title={st('selection.card.technical')}>
                <IdRow label={st('selection.card.tech.id')} id={model.id} onCopy={copy} st={st} />
                {model.signalId === null ? null : (
                  <IdRow
                    label={st('selection.card.tech.signalId')}
                    id={model.signalId}
                    onCopy={copy}
                    st={st}
                  />
                )}
                {model.connected.length === 0 ? null : (
                  <IdList
                    label={st('selection.card.tech.segmentIds')}
                    ids={model.connected.map((e) => e.id)}
                  />
                )}
              </TechnicalDetails>
            </>
          ) : null}
          {model.kind === 'signal' ? (
            <SignalBody model={model} names={names} plural={plural} st={st} onCopy={copy} />
          ) : null}
        </div>
      </section>
    </>
  );
}

/**
 * An icon-only button of the card, as the shell's `IconButton` builds it (Tooltip, `aria-label` from
 * the same text), but sized here: `IconButton` always carries `size-9`, and the docked chip must fit
 * in the strip between the status chips and the panel toggles.
 */
function CardButton({
  icon,
  label,
  compact,
  ...rest
}: { icon: IconName; label: string; compact: boolean } & Omit<
  ComponentProps<'button'>,
  'aria-label' | 'children' | 'type'
>): ReactElement {
  return (
    <Tooltip label={label}>
      <button
        type="button"
        aria-label={label}
        className={cx(
          'inline-flex shrink-0 items-center justify-center rounded-md border border-line bg-surface text-primary transition-colors hover:bg-primary-container',
          compact ? 'size-6' : 'size-7',
        )}
        {...rest}
      >
        <Icon name={icon} size={14} />
      </button>
    </Tooltip>
  );
}

const unnamedCount = (connected: readonly { name: string | null }[]): number =>
  connected.filter((e) => e.name === null || e.name.trim() === '').length;

type St = ReturnType<typeof useSelectionT>;

function SignalBody({
  model,
  names,
  plural,
  st,
  onCopy,
}: {
  model: Extract<InfoModel, { kind: 'signal' }>;
  names: Intl.ListFormat;
  plural: (base: PluralBase, count: number) => string;
  st: St;
  onCopy: (id: string) => void;
}): ReactElement {
  const labels: string[] = [];
  let unnamed = 0;
  for (const i of model.intersections) {
    if (i.streetNames.length === 0) {
      unnamed += 1;
      continue;
    }
    const label = names.format(i.streetNames);
    if (!labels.includes(label)) labels.push(label);
  }
  return (
    <>
      {model.junctionIds.length === 0 ? null : (
        <p className="m-0 font-medium">
          {plural('selection.card.signalControls', model.junctionIds.length)}
        </p>
      )}
      {labels.length === 0 ? null : (
        <ul
          data-testid="selection-signal-intersections"
          className="m-0 max-h-32 shrink-0 list-disc overflow-y-auto ps-5"
        >
          {labels.map((label) => (
            <li key={label} className="break-words">
              {label}
            </li>
          ))}
        </ul>
      )}
      {labels.length === 0 || unnamed === 0 ? null : (
        <p className="m-0 text-xs text-muted">{plural('selection.card.signalUnnamed', unnamed)}</p>
      )}
      {model.linkCount === null ? null : (
        <p className="m-0">{plural('selection.card.signalHeads', model.linkCount)}</p>
      )}
      <TechnicalDetails title={st('selection.card.technical')}>
        <IdRow label={st('selection.card.tech.id')} id={model.id} onCopy={onCopy} st={st} />
        {model.junctionIds.length === 0 ? null : (
          <IdList label={st('selection.card.tech.intersectionIds')} ids={model.junctionIds} />
        )}
        <p className="m-0">{st('selection.card.signalProgram')}</p>
      </TechnicalDetails>
    </>
  );
}

function TechnicalDetails({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details
      data-testid="selection-card-technical"
      className="mt-1 min-w-0 shrink-0 rounded-md border border-map-overlay-line"
    >
      <summary className="cursor-pointer rounded-md px-2 py-1 text-xs font-medium">{title}</summary>
      <div className="flex min-w-0 flex-col gap-1 px-2 pb-2 text-xs">{children}</div>
    </details>
  );
}

/** One raw id, cut with an ellipsis; the full id is in `title` and the copy button's name. */
function IdRow({
  label,
  id,
  onCopy,
  st,
}: {
  label: string;
  id: string;
  onCopy: (id: string) => void;
  st: St;
}): ReactElement {
  return (
    <div className="flex min-w-0 items-center gap-2">
      <span className="shrink-0">{label}</span>
      <code
        title={id}
        data-testid="selection-card-id"
        className="min-w-0 flex-1 truncate font-mono"
      >
        {id}
      </code>
      <button
        type="button"
        aria-label={st('selection.card.copyIdLabel', { id })}
        onClick={() => {
          onCopy(id);
        }}
        className="shrink-0 rounded border border-line bg-surface px-1.5 py-0.5 font-medium text-primary hover:bg-primary-container"
      >
        {st('selection.card.copyId')}
      </button>
    </div>
  );
}

function IdList({ label, ids }: { label: string; ids: readonly string[] }): ReactElement {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <span>{label}</span>
      <ul className="m-0 max-h-24 min-w-0 list-none overflow-y-auto p-0">
        {ids.map((id) => (
          <li key={id} title={id} className="truncate font-mono">
            {id}
          </li>
        ))}
      </ul>
    </div>
  );
}
