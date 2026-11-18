// FeatureList (Requirements 8.4, 8.5, 8.7): a labeled search field and a listbox of the road
// segments and intersections the user may edit. Arrow keys move, Enter selects and fits the map,
// Escape (handled at the editor root) clears the selection and returns focus here.
import { MUTED_TEXT, PANEL_HEADING, PANEL_SECTION } from '../styles';
import { useEffect, useId, useMemo, useState, type KeyboardEvent, type ReactElement } from 'react';
import { CONTROL_CLASS } from '../../../shared';
import { useEditorT } from '../i18n/editor-messages';
import type { NetworkJunction } from '../map/network-geometry';
import { junctionTypeText } from '../map/lane-text';
import { useGeometryIndex } from '../map/use-geometry-index';
import { featureListEntries } from '../session/editor-state';
import { useDispatch, useEditorState } from '../session/store';

export const FEATURE_LIST_ID = 'ed-feature-list';
const MAX_ROWS = 200;

export function FeatureList(): ReactElement | null {
  const t = useEditorT();
  const state = useEditorState();
  const dispatch = useDispatch();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const searchId = useId();
  const geometry = useGeometryIndex();
  const area = state.area;
  const laneCounts = useMemo(() => {
    const out = new Map<string, number>();
    for (const f of state.area?.roads.features ?? []) {
      if (f.properties.kind === 'edge') out.set(f.id, f.properties.laneCount);
    }
    return out;
  }, [state.area]);
  const entries = useMemo(
    () =>
      area === null
        ? []
        : featureListEntries(area.roads, area.context, query, (laneCount) =>
            t('editor.featureList.unnamedEdge', { lanes: String(laneCount) }),
          ),
    [area, query, t],
  );
  const selectedId = state.selection?.id ?? null;
  const selectedIndex = useMemo(
    () =>
      selectedId === null ? -1 : entries.slice(0, MAX_ROWS).findIndex((e) => e.id === selectedId),
    [entries, selectedId],
  );
  // A selection made on the map moves the list to it, without moving focus.
  useEffect(() => {
    if (selectedIndex < 0) return;
    setActive(selectedIndex);
    const option = document.getElementById(`${FEATURE_LIST_ID}-opt-${String(selectedIndex)}`);
    if (typeof option?.scrollIntoView === 'function') option.scrollIntoView({ block: 'nearest' });
  }, [selectedIndex]);
  if (area === null) return null;
  const shown = entries.slice(0, MAX_ROWS);
  const activeIndex = Math.min(active, Math.max(0, shown.length - 1));
  const optionId = (index: number): string => `${FEATURE_LIST_ID}-opt-${String(index)}`;

  const choose = (index: number): void => {
    const entry = shown[index];
    if (entry === undefined) return;
    dispatch({ type: 'select', selection: { kind: entry.kind, id: entry.id } });
    dispatch({ type: 'showOnMap', ids: [entry.id] });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLUListElement>): void => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActive(Math.min(shown.length - 1, activeIndex + 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActive(Math.max(0, activeIndex - 1));
    } else if (event.key === 'Home') {
      event.preventDefault();
      setActive(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      setActive(Math.max(0, shown.length - 1));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      choose(activeIndex);
    }
  };

  return (
    <section className={PANEL_SECTION} aria-labelledby={`${searchId}-h`}>
      <h3 className={PANEL_HEADING} id={`${searchId}-h`}>
        {t('editor.featureList.heading')}
      </h3>
      <label htmlFor={searchId} className="text-sm font-medium text-on-surface">
        {t('editor.featureList.search')}
      </label>
      <input
        className={CONTROL_CLASS}
        id={searchId}
        type="search"
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setActive(0);
        }}
      />
      <p aria-live="polite" className={MUTED_TEXT}>
        {t('editor.featureList.count', { count: String(entries.length) })}
      </p>
      <ul
        id={FEATURE_LIST_ID}
        role="listbox"
        tabIndex={0}
        className="m-0 max-h-56 list-none overflow-y-auto rounded-md border border-line bg-sunken p-1"
        aria-label={t('editor.featureList.label')}
        aria-activedescendant={shown.length === 0 ? undefined : optionId(activeIndex)}
        onKeyDown={onKeyDown}
      >
        {shown.map((entry, index) => {
          const selected = state.selection?.id === entry.id;
          return (
            <li
              key={`${entry.kind}:${entry.id}`}
              id={optionId(index)}
              role="option"
              aria-selected={selected}
              data-active={index === activeIndex}
              className="cursor-pointer rounded-sm px-2 py-1.5 text-sm text-on-surface hover:bg-overlay aria-selected:bg-primary aria-selected:text-on-primary data-[active=true]:outline data-[active=true]:outline-2 data-[active=true]:-outline-offset-2 data-[active=true]:outline-focus"
              onClick={() => {
                setActive(index);
                choose(index);
              }}
            >
              {entry.kind === 'edge'
                ? t('editor.featureList.roadSegment', { name: entry.label })
                : t('editor.featureList.intersection', { name: entry.label })}
              {entry.kind === 'edge' && area.context.edges.get(entry.id)?.name == null ? (
                <span className="ml-2 text-xs opacity-75">{entry.id}</span>
              ) : null}
              {entry.kind === 'edge' ? (
                <>
                  {' '}
                  <span className="ml-2 text-xs opacity-75">
                    {t('editor.featureList.lanes', {
                      count: String(
                        geometry === null
                          ? (laneCounts.get(entry.id) ?? 0)
                          : (geometry.lanesByEdge.get(entry.id)?.length ?? 0),
                      ),
                    })}
                  </span>
                </>
              ) : null}
              {entry.kind === 'junction' && geometry?.junctionById.has(entry.id) === true ? (
                <>
                  {' '}
                  <span className="ml-2 text-xs opacity-75">
                    {t('editor.featureList.intersectionSummary', {
                      type: junctionTypeText(
                        (geometry.junctionById.get(entry.id) as NetworkJunction).type,
                        t,
                      ),
                      count: String(geometry.connectionsByJunction.get(entry.id)?.length ?? 0),
                    })}
                  </span>
                </>
              ) : null}
            </li>
          );
        })}
      </ul>
      {entries.length > MAX_ROWS ? (
        <p className={MUTED_TEXT}>
          {t('editor.featureList.truncated', { count: String(MAX_ROWS) })}
        </p>
      ) : null}
    </section>
  );
}
