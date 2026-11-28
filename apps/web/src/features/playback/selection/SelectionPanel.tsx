// SelectionPanel: the keyboard and screen-reader path to the replay selection (P0). A combobox
// finds a road segment by street name or id, an intersection or a traffic signal by id; chosen
// items are listed with a remove button; "Clear selection" empties it. Every pick from the list
// adds to the selection, because a keyboard user has no shift+click. The map and this panel edit
// the same controller, so a click on the map shows up here and the other way round.
import { useId, useMemo, useState, useSyncExternalStore, type ReactElement } from 'react';
import { IconButton, TextField, cx } from '../../../shared';
import { TEXT_BUTTON } from '../ui/classes';
import type { SelectionController } from './selection-controller';
import { labelOf, searchIndex, type SearchOption } from './selection-index';
import { itemsOf, type SelectionItem } from './selection-model';
import { useSelectionT } from './selection-catalog';

export interface SelectionPanelProps {
  controller: SelectionController;
}

export function useSelectionSnapshot(controller: SelectionController) {
  return useSyncExternalStore(controller.subscribe, controller.snapshot, controller.snapshot);
}

export function SelectionPanel({ controller }: SelectionPanelProps): ReactElement {
  const st = useSelectionT();
  const snap = useSelectionSnapshot(controller);
  const listId = useId();
  const statusId = useId();
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState(0);
  const loaded = snap.index.edges.size + snap.index.junctions.size + snap.index.signals.size > 0;
  const options = useMemo(
    () => (open && loaded ? searchIndex(snap.index, query) : []),
    [open, loaded, snap.index, query],
  );
  const selected = itemsOf(snap.ids);
  const kindText = (item: SelectionItem): string => st(`selection.kind.${item.kind}`);
  const optionId = (i: number): string => `${listId}-opt-${String(i)}`;
  const choose = (option: SearchOption): void => {
    controller.select({ kind: option.kind, id: option.id }, true);
    setQuery('');
    setOpen(false);
    setHighlight(0);
  };
  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>): void => {
    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        if (!open) setOpen(true);
        else setHighlight((h) => Math.min(h + 1, Math.max(options.length - 1, 0)));
        break;
      case 'ArrowUp':
        e.preventDefault();
        setHighlight((h) => Math.max(h - 1, 0));
        break;
      case 'Enter': {
        const option = options[highlight];
        if (open && option !== undefined) {
          e.preventDefault();
          choose(option);
        }
        break;
      }
      case 'Escape':
        // Closes the list first; the map's Esc (clear selection) is not reached from here.
        if (open) {
          e.preventDefault();
          e.stopPropagation();
          setOpen(false);
        } else if (query !== '') {
          e.preventDefault();
          e.stopPropagation();
          setQuery('');
        }
        break;
      default:
        break;
    }
  };
  const status = !open
    ? ''
    : !loaded
      ? st('selection.search.loading')
      : options.length === 0
        ? st('selection.search.none')
        : st('selection.search.count', { count: String(options.length) });
  return (
    <section
      aria-label={st('selection.title')}
      data-testid="selection-panel"
      className="flex flex-col gap-2"
    >
      <h3 className="m-0 text-xs font-medium text-muted">{st('selection.title')}</h3>
      <div className="relative">
        <TextField
          label={st('selection.search.label')}
          hint={st('selection.search.hint')}
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={open && options.length > 0 ? optionId(highlight) : undefined}
          aria-describedby={statusId}
          autoComplete="off"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
            setHighlight(0);
          }}
          onFocus={() => {
            setOpen(true);
          }}
          onBlur={() => {
            setOpen(false);
          }}
          onKeyDown={onKeyDown}
        />
        <ul
          id={listId}
          role="listbox"
          aria-label={st('selection.search.results')}
          hidden={!open || options.length === 0}
          className="absolute inset-x-0 z-20 mt-1 max-h-56 list-none overflow-y-auto rounded-md border border-line bg-surface p-1 shadow-overlay"
        >
          {options.map((o, i) => (
            <li
              key={`${o.kind}:${o.id}`}
              id={optionId(i)}
              role="option"
              aria-selected={i === highlight}
              aria-label={st('selection.search.option', {
                label: o.label,
                kind: st(`selection.kind.${o.kind}`),
              })}
              // The input keeps focus: pressing an option must not blur it before the click lands.
              onMouseDown={(e) => {
                e.preventDefault();
              }}
              onClick={() => {
                choose(o);
              }}
              className={cx(
                'flex cursor-pointer items-baseline justify-between gap-2 rounded px-2 py-1 text-sm',
                i === highlight ? 'bg-primary-container' : 'hover:bg-hover',
              )}
            >
              <span className="break-words">{o.label}</span>
              <span className="shrink-0 text-xs text-muted">{st(`selection.kind.${o.kind}`)}</span>
            </li>
          ))}
        </ul>
        <p id={statusId} role="status" aria-live="polite" className="sr-only">
          {status}
        </p>
      </div>
      {selected.length === 0 ? (
        <p className="m-0 text-xs text-muted">{st('selection.list.empty')}</p>
      ) : (
        <ul
          aria-label={st('selection.list.label')}
          className="m-0 flex max-h-40 list-none flex-col gap-1 overflow-y-auto p-0"
        >
          {selected.map((item) => {
            const label = labelOf(snap.index, item);
            const active = snap.active?.kind === item.kind && snap.active.id === item.id;
            return (
              <li
                key={`${item.kind}:${item.id}`}
                className="flex items-center justify-between gap-1"
              >
                <button
                  type="button"
                  aria-pressed={active}
                  aria-label={st('selection.item.show', { label, kind: kindText(item) })}
                  onClick={() => {
                    controller.setActive(item);
                  }}
                  className="min-h-9 min-w-0 flex-1 rounded-md border border-line bg-surface px-2 py-1 text-start text-sm aria-pressed:border-primary aria-pressed:bg-primary-container"
                >
                  <span className="block break-words">{label}</span>
                  <span className="block text-xs text-muted">{kindText(item)}</span>
                </button>
                <IconButton
                  icon="x"
                  iconSize={14}
                  label={st('selection.item.remove', { label, kind: kindText(item) })}
                  variant="secondary"
                  className="size-9"
                  onClick={() => {
                    controller.remove(item);
                  }}
                />
              </li>
            );
          })}
        </ul>
      )}
      <button
        type="button"
        className={TEXT_BUTTON}
        disabled={selected.length === 0}
        onClick={() => {
          controller.clear();
        }}
      >
        {st('selection.clear')}
      </button>
    </section>
  );
}
