// Entrances and exits dialog: one table row per entrance or exit road, grouped by place outside the
// area. Each row has the place and the road as map links, and a one-line choice (Enter, Leave,
// Both, Not used) as a real radio group. A choice sends the same `trafficInputSet` event the
// checkbox editor always sent (SOURCE, SINK, BOTH, none), under the same permissions
// (`trafficInput.*`). Roles without them, and any role while the traffic builds, read the same table
// as text. A filter box and "Only places with problems" narrow long lists.
import { useId, useState, type ReactElement } from 'react';
import { buttonClass, CONTROL_CLASS } from '../../../../shared';
import { useEditorT } from '../../i18n/editor-messages';
import { useEdgeName } from '../../map/edge-name';
import { useAvailability, useDispatch, useEditorState } from '../../session/store';
import { EditorDialog } from '../../shared-ui/EditorDialog';
import { MapLink } from '../../shared-ui/MapLink';
import { BODY_TEXT, MUTED_TEXT } from '../../styles';
import { zoneCounts } from '../../zones/zone-counts';
import { placesOf } from '../model/places';
import { ENTRANCE_CHOICES, choiceOf, flagsOf, type EntranceChoice } from './choice';
import { filterPlaces, summarizeEntrances } from './summary';

const CHOICE_LABEL = {
  enter: 'editor.entrances.choice.enter',
  leave: 'editor.entrances.choice.leave',
  both: 'editor.setup.entrances.both',
  none: 'editor.setup.entrances.none.choice',
} as const;
const CHOICE_TEXT = {
  enter: 'editor.trafficInput.state.SOURCE',
  leave: 'editor.trafficInput.state.SINK',
  both: 'editor.trafficInput.state.BOTH',
  none: 'editor.trafficInput.state.NONE',
} as const;
const SEGMENT =
  'flex min-h-9 cursor-pointer items-center justify-center rounded-md border border-transparent px-3 text-sm text-on-surface has-[:checked]:border-primary has-[:checked]:bg-primary has-[:checked]:text-on-primary has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60';
const TH_CLASS = 'border-b border-line-strong px-2 py-2 text-left text-xs font-semibold text-muted';
const TD_CLASS = 'border-b border-line px-2 py-1 align-middle';

const quote = (value: string): string => value.replace(/["\\]/g, '\\$&');

/** The element to focus: the row asked for, else the first road of the place, else the first row. */
export function pickEntrancesFocus(body: HTMLElement, rowKey: string | null): HTMLElement | null {
  const radio = (root: Element | null): HTMLElement | null =>
    root?.querySelector<HTMLElement>('input[type="radio"]:checked, input[type="radio"]') ?? null;
  const link = (root: Element | null): HTMLElement | null =>
    root?.querySelector<HTMLElement>('button') ?? null;
  if (rowKey !== null) {
    const exact = body.querySelector(`[data-row-key="${quote(rowKey)}"]`);
    const place = body.querySelector(`[data-place-key="${quote(rowKey)}"]`);
    const found = radio(exact) ?? link(exact) ?? radio(place) ?? link(place);
    if (found !== null) return found;
  }
  return (
    radio(body.querySelector('tbody')) ??
    body.querySelector<HTMLElement>('input:not([disabled]), button:not([disabled])')
  );
}

export function EntrancesDialog(props: {
  /** A place id or `placeId:roadId` row key to focus, or null for the first row. */
  readonly rowKey: string | null;
  readonly onClose: () => void;
  readonly onLeaveForMap: (rowKey: string | null) => void;
}): ReactElement {
  const t = useEditorT();
  const state = useEditorState();
  const dispatch = useDispatch();
  const availability = useAvailability();
  const edgeName = useEdgeName();
  const filterId = useId();
  const [query, setQuery] = useState('');
  const [onlyProblems, setOnlyProblems] = useState(false);

  const draft = state.demand.draft;
  const cells = draft?.rows.map((r) => r.cell) ?? [];
  const inputs = draft?.trafficInputs ?? [];
  const outside = placesOf(state).filter((p) => p.kind === 'SURROUNDING');
  const summary = summarizeEntrances(outside, cells);
  const problemIds = new Set(summary.problems.map((p) => p.zoneId));
  const problemOf = new Map(summary.problems.map((p) => [p.zoneId, p]));
  const shown = filterPlaces(outside, query, onlyProblems, problemIds, edgeName);
  const canEdit =
    availability['trafficInput.source'] && availability['trafficInput.sink'] && !state.projectGone;
  const busy = state.demand.build.kind === 'inFlight' || state.demand.build.kind === 'polling';
  const editable = canEdit && !busy;
  const set = (edgeId: string, zoneId: string, choice: EntranceChoice): void => {
    dispatch({ type: 'trafficInputSet', edgeId, zoneId, ...flagsOf(choice) });
  };

  return (
    <EditorDialog
      name="entrances"
      title={t('editor.setup.step.entrances')}
      onClose={props.onClose}
      onLeaveForMap={props.onLeaveForMap}
      pickFocus={(body) => pickEntrancesFocus(body, props.rowKey)}
    >
      {canEdit ? null : <p className={BODY_TEXT}>{t('editor.demand.readOnly')}</p>}
      {canEdit && busy ? <p className={BODY_TEXT}>{t('editor.entrances.locked')}</p> : null}
      <p className={BODY_TEXT}>
        {t('editor.entrances.summary.count', {
          marked: String(summary.marked),
          total: String(summary.total),
          enters: String(summary.enters),
          leaves: String(summary.leaves),
        })}
      </p>
      <div className="flex flex-wrap items-end gap-4">
        <span className="flex min-w-[14rem] flex-col gap-1">
          <label className="text-sm font-medium text-on-surface" htmlFor={filterId}>
            {t('editor.entrances.filter')}
          </label>
          <input
            id={filterId}
            type="search"
            className={CONTROL_CLASS}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
            }}
          />
        </span>
        <label className="flex min-h-9 items-center gap-2 text-sm text-on-surface">
          <input
            type="checkbox"
            checked={onlyProblems}
            onChange={(e) => {
              setOnlyProblems(e.target.checked);
            }}
          />
          {t('editor.entrances.onlyProblems')}
        </label>
      </div>
      {outside.length === 0 ? (
        <p className={BODY_TEXT}>{t('editor.setup.entrances.noPlaces')}</p>
      ) : shown.length === 0 ? (
        <p role="status" className={BODY_TEXT}>
          {t('editor.entrances.noMatch')}
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[36rem] border-collapse text-sm">
            <caption className="sr-only">{t('editor.setup.step.entrances')}</caption>
            <thead>
              <tr>
                <th scope="col" className={`${TH_CLASS} w-[30%]`}>
                  {t('editor.entrances.column.road')}
                </th>
                <th scope="col" className={TH_CLASS}>
                  {t('editor.entrances.column.mark')}
                </th>
              </tr>
            </thead>
            {shown.map((place) => {
              const zone = state.zones.zoneSet?.features.find(
                (f) => f.properties.zoneId === place.zoneId,
              );
              const counts = zone === undefined ? null : zoneCounts(zone.properties, inputs);
              const problem = problemOf.get(place.zoneId);
              return (
                <tbody key={place.zoneId} data-place-key={place.zoneId}>
                  <tr className="bg-sunken">
                    <th scope="colgroup" colSpan={2} className="px-2 py-2 text-left">
                      <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                        <MapLink
                          target={{ kind: 'place', id: place.zoneId }}
                          label={place.name}
                          rowKey={place.zoneId}
                        />
                        {counts === null ? null : (
                          <span className={MUTED_TEXT}>
                            {t('editor.zones.badge', {
                              entrances: String(counts.entrances),
                              exits: String(counts.exits),
                            })}
                          </span>
                        )}
                        {editable && place.gateways.length > 1 ? (
                          <button
                            type="button"
                            className={buttonClass()}
                            aria-label={t('editor.entrances.markAllBothFor', {
                              zoneName: place.name,
                            })}
                            onClick={() => {
                              for (const g of place.gateways) set(g.edgeId, place.zoneId, 'both');
                            }}
                          >
                            {t('editor.entrances.markAllBoth')}
                          </button>
                        ) : null}
                      </span>
                      {problem?.noEntrance === true ? (
                        <span role="note" className="block text-xs font-normal text-danger-text">
                          <span aria-hidden="true">{t('editor.common.warningMark')}</span>{' '}
                          {t('editor.setup.entrances.warnEnter', { zoneName: place.name })}
                        </span>
                      ) : null}
                      {problem?.noExit === true ? (
                        <span role="note" className="block text-xs font-normal text-danger-text">
                          <span aria-hidden="true">{t('editor.common.warningMark')}</span>{' '}
                          {t('editor.setup.entrances.warnLeave', { zoneName: place.name })}
                        </span>
                      ) : null}
                    </th>
                  </tr>
                  {place.gateways.length === 0 ? (
                    <tr>
                      <td colSpan={2} className={TD_CLASS}>
                        {t('editor.setup.entrances.noRoads', { zoneName: place.name })}
                      </td>
                    </tr>
                  ) : null}
                  {place.gateways.map((g) => {
                    const choice = choiceOf(g.direction);
                    const name = edgeName(g.edgeId);
                    const rowKey = `${place.zoneId}:${g.edgeId}`;
                    return (
                      <tr key={g.edgeId} data-row-key={rowKey}>
                        <td className={TD_CLASS}>
                          <MapLink
                            target={{ kind: 'edge', id: g.edgeId }}
                            label={name}
                            rowKey={rowKey}
                          />
                        </td>
                        <td className={TD_CLASS}>
                          {editable ? (
                            <div
                              role="radiogroup"
                              aria-label={t('editor.setup.entrances.road', {
                                edgeName: name,
                                zoneName: place.name,
                              })}
                              className="flex flex-wrap gap-1"
                            >
                              {ENTRANCE_CHOICES.map((c) => (
                                <label key={c} className={SEGMENT}>
                                  <input
                                    type="radio"
                                    className="sr-only"
                                    name={`entrance-${place.zoneId}-${g.edgeId}`}
                                    checked={choice === c}
                                    onChange={() => {
                                      set(g.edgeId, place.zoneId, c);
                                    }}
                                  />
                                  {t(CHOICE_LABEL[c])}
                                </label>
                              ))}
                            </div>
                          ) : (
                            t(CHOICE_TEXT[choice])
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              );
            })}
          </table>
        </div>
      )}
    </EditorDialog>
  );
}
