// Desire_Line_Table (Requirements 23.7 to 23.11): the text twin of the Desire_Line_Layer, read-only
// for every role. Sortable headers (Enter or Space, `aria-sort`), a same-zone row group for trips that
// are not drawn, and Enter or a click on a row highlights its line on the map.
import { BODY_TEXT, FIELDSET, LEGEND, PANEL_SECTION, PANEL_SUBHEADING, TD } from '../styles';
import { buttonClass } from '../../../shared';
import { VEHICLE_CLASSES, type VehicleClass } from '@simtj/contracts';
import { useMemo, useState, type ReactElement } from 'react';
import { useEditorT, type EditorMessageKey } from '../i18n/editor-messages';
import { useDispatch, useEditorState } from '../session/store';
import { useDesireFilter } from './desire-filter';
import { toCreateDemandBuildRequest } from './logic/demand-draft';
import {
  deriveDesireLines,
  desireTableRows,
  nextSort,
  sortDesireRows,
  type DesireColumn,
  type SortState,
} from './logic/desire-lines';

const COLUMNS: ReadonlyArray<{ column: DesireColumn; key: EditorMessageKey }> = [
  { column: 'origin', key: 'editor.desireLines.column.origin' },
  { column: 'destination', key: 'editor.desireLines.column.destination' },
  { column: 'volume', key: 'editor.desireLines.column.volume' },
  { column: 'through', key: 'editor.desireLines.column.through' },
];

export function DesireLineTable(): ReactElement | null {
  const t = useEditorT();
  const state = useEditorState();
  const dispatch = useDispatch();
  const [classes, setClasses] = useDesireFilter();
  const [sort, setSort] = useState<SortState>({ column: 'volume', dir: 'descending' });
  const zoneSet = state.zones.networkMismatch ? null : state.zones.zoneSet;
  const draft = state.demand.draft;
  const model = useMemo(() => {
    if (zoneSet === null || draft === null) return null;
    const derived = deriveDesireLines(toCreateDemandBuildRequest(draft).odMatrix, zoneSet, classes);
    return desireTableRows(derived, zoneSet);
  }, [zoneSet, draft, classes]);
  if (model === null) return null;
  const rows = sortDesireRows(model.drawn, sort.column, sort.dir);
  const selected = state.selection?.kind === 'desireLine' ? state.selection.id : null;
  const toggle = (vc: VehicleClass, on: boolean): void => {
    const next = new Set(classes);
    if (on) next.add(vc);
    else next.delete(vc);
    setClasses(next);
  };
  const activate = (column: DesireColumn): void => {
    setSort(nextSort(sort, column));
  };

  return (
    <section className={PANEL_SECTION} aria-labelledby="ed-desire-h">
      <h4 className={PANEL_SUBHEADING} id="ed-desire-h">
        {t('editor.desireLines.title')}
      </h4>
      <p className={BODY_TEXT}>{t('editor.desireLines.notSimulated')}</p>
      <fieldset className={FIELDSET}>
        <legend className={LEGEND}>{t('editor.desireLines.filter')}</legend>
        {VEHICLE_CLASSES.filter((c) => c !== 'bicycle').map((vc) => (
          <label key={vc} className="mr-2 inline-flex items-center gap-1 text-sm">
            <input
              type="checkbox"
              checked={classes.has(vc)}
              onChange={(e) => {
                toggle(vc, e.target.checked);
              }}
            />{' '}
            {t(`editor.vehicleClass.${vc}` as EditorMessageKey)}
          </label>
        ))}
      </fieldset>
      {rows.length === 0 && model.sameZone.length === 0 ? (
        <p className={BODY_TEXT}>{t('editor.desireLines.none')}</p>
      ) : null}
      <table aria-labelledby="ed-desire-h">
        <thead>
          <tr>
            {COLUMNS.map(({ column, key }) => (
              <th key={column} scope="col" aria-sort={sort.column === column ? sort.dir : 'none'}>
                <button
                  type="button"
                  className={buttonClass()}
                  onClick={() => {
                    activate(column);
                  }}
                >
                  {t(key)}
                  {sort.column === column ? (
                    <span>
                      {' '}
                      {t('editor.common.parenthetical', {
                        text: t(`editor.desireLines.sorted.${sort.dir}`),
                      })}
                    </span>
                  ) : null}
                </button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const label = t('editor.desireLines.row', {
              origin: row.originName,
              destination: row.destinationName,
            });
            return (
              <tr
                key={row.lineId}
                tabIndex={0}
                aria-selected={selected === row.lineId}
                onClick={() => {
                  dispatch({ type: 'desireLineHighlighted', lineId: row.lineId, label });
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    dispatch({ type: 'desireLineHighlighted', lineId: row.lineId, label });
                  }
                }}
              >
                <td className={TD}>{row.originName}</td>
                <td className={TD}>{row.destinationName}</td>
                <td className={TD}>{String(row.volume)}</td>
                <td className={TD}>
                  {row.through ? t('editor.common.yes') : t('editor.common.no')}
                </td>
              </tr>
            );
          })}
        </tbody>
        {model.sameZone.length > 0 ? (
          <tbody>
            <tr>
              <th scope="rowgroup" colSpan={4}>
                {t('editor.desireLines.sameZone')}
              </th>
            </tr>
            {model.sameZone.map((z) => (
              <tr key={z.zoneId}>
                <td className={TD}>{z.zoneName}</td>
                <td className={TD}>{z.zoneName}</td>
                <td className={TD}>{String(z.volume)}</td>
                <td className={TD}>{t('editor.common.no')}</td>
              </tr>
            ))}
          </tbody>
        ) : null}
      </table>
    </section>
  );
}
