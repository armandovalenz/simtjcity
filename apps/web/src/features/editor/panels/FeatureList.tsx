// FeatureList (Requirements 8.4, 8.5, 8.7): a labeled search field and a listbox of the road
// segments and intersections the user may edit. Arrow keys move, Enter selects and fits the map,
// Escape (handled at the editor root) clears the selection and returns focus here.
import { useId, useMemo, useState, type KeyboardEvent, type ReactElement } from 'react';
import { useT } from '../../../shared';
import { featureListEntries } from '../session/editor-state';
import { useDispatch, useEditorState } from '../session/store';

export const FEATURE_LIST_ID = 'ed-feature-list';
const MAX_ROWS = 200;

export function FeatureList(): ReactElement | null {
  const t = useT();
  const state = useEditorState();
  const dispatch = useDispatch();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const searchId = useId();
  const area = state.area;
  const entries = useMemo(
    () => (area === null ? [] : featureListEntries(area.roads, area.context, query)),
    [area, query],
  );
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
    <section aria-labelledby={`${searchId}-h`}>
      <h3 id={`${searchId}-h`}>{t('editor.featureList.heading')}</h3>
      <label htmlFor={searchId}>{t('editor.featureList.search')}</label>
      <input
        id={searchId}
        type="search"
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setActive(0);
        }}
      />
      <p aria-live="polite">{t('editor.featureList.count', { count: String(entries.length) })}</p>
      <ul
        id={FEATURE_LIST_ID}
        role="listbox"
        tabIndex={0}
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
              onClick={() => {
                setActive(index);
                choose(index);
              }}
            >
              {entry.kind === 'edge'
                ? t('editor.featureList.roadSegment', { name: entry.label })
                : t('editor.featureList.intersection', { name: entry.label })}
            </li>
          );
        })}
      </ul>
      {entries.length > MAX_ROWS ? (
        <p>{t('editor.featureList.truncated', { count: String(MAX_ROWS) })}</p>
      ) : null}
    </section>
  );
}
