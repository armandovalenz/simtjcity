// Desire_Line_Table (Requirements 23.7 to 23.11): the text twin of the Desire_Line_Layer, read-only
// for every role. Sortable headers (Enter or Space, `aria-sort`), a same-zone row group for trips that
// are not drawn, and Enter or a click on a row highlights its line on the map.
import {
  BODY_TEXT,
  FIELDSET,
  LEGEND,
  LIST,
  MUTED_TEXT,
  PANEL_SECTION,
  PANEL_SUBHEADING,
  TD,
} from '../styles';
import { buttonClass } from '../../../shared';
import { VEHICLE_CLASSES, type VehicleClass } from '@simtj/contracts';
import { useMemo, useState, type ReactElement } from 'react';
import { EditorDialog, useDialogHost } from '../shared-ui/EditorDialog';
import { MapLink } from '../shared-ui/MapLink';
import { useEditorT, type EditorMessageKey } from '../i18n/editor-messages';
import { useEditorState } from '../session/store';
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
  const [classes, setClasses] = useDesireFilter();
  const [sort, setSort] = useState<SortState>({ column: 'volume', dir: 'descending' });
  const host = useDialogHost<{ readonly rowKey: string | null }>(
    'desire',
    t('editor.desireLines.dialogTitle'),
    (rowKey) => ({ rowKey }),
  );
  const zoneSet = state.zones.networkMismatch ? null : state.zones.zoneSet;
  const draft = state.demand.draft;
  const model = useMemo(() => {
    if (zoneSet === null || draft === null) return null;
    const derived = deriveDesireLines(toCreateDemandBuildRequest(draft).odMatrix, zoneSet, classes);
    return desireTableRows(derived, zoneSet);
  }, [zoneSet, draft, classes]);
  if (model === null) return null;
  const rows = sortDesireRows(model.drawn, sort.column, sort.dir);
  const top = sortDesireRows(model.drawn, 'volume', 'descending').slice(0, 3);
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
      <p className={BODY_TEXT} data-testid="desire-summary">
        {t('editor.desireLines.summary', {
          count: String(model.drawn.length),
        })}
      </p>
      {top.length > 0 ? (
        <ul className={LIST} aria-label={t('editor.desireLines.topLabel')}>
          {top.map((row) => (
            <li key={row.lineId}>
              <MapLink
                target={{
                  kind: 'desireLine',
                  id: row.lineId,
                  lineLabel: t('editor.desireLines.row', {
                    origin: row.originName,
                    destination: row.destinationName,
                  }),
                }}
                label={t('editor.desireLines.row', {
                  origin: row.originName,
                  destination: row.destinationName,
                })}
              />{' '}
              <span className={MUTED_TEXT}>
                {t('editor.desireLines.volumeN', { volume: String(row.volume) })}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {rows.length > 0 || model.sameZone.length > 0 ? (
        <div>
          <button
            ref={host.openerRef}
            type="button"
            className={buttonClass('secondary')}
            onClick={() => {
              host.tryOpen({ rowKey: null });
            }}
          >
            {t('editor.desireLines.openAll')}
          </button>
        </div>
      ) : null}
      {host.open === null ? null : (
        <EditorDialog
          name="desire"
          title={t('editor.desireLines.dialogTitle')}
          onClose={host.close}
          onLeaveForMap={host.leaveForMap}
          pickFocus={(body) => {
            const key = host.open?.rowKey ?? null;
            const row =
              key === null
                ? undefined
                : Array.from(body.querySelectorAll<HTMLElement>('[data-row-key]')).find(
                    (r) => r.getAttribute('data-row-key') === key,
                  );
            return (
              row?.querySelector<HTMLElement>('button') ??
              body.querySelector<HTMLElement>('thead button')
            );
          }}
        >
          <p className={BODY_TEXT}>{t('editor.desireLines.notSimulated')}</p>
          <table aria-label={t('editor.desireLines.title')}>
            <thead>
              <tr>
                {COLUMNS.map(({ column, key }) => (
                  <th
                    key={column}
                    scope="col"
                    aria-sort={sort.column === column ? sort.dir : 'none'}
                  >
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
                    data-row-key={row.lineId}
                    aria-selected={selected === row.lineId}
                  >
                    <td className={TD}>
                      <MapLink
                        target={{ kind: 'desireLine', id: row.lineId, lineLabel: label }}
                        label={row.originName}
                        rowKey={row.lineId}
                      />
                    </td>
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
        </EditorDialog>
      )}
    </section>
  );
}
