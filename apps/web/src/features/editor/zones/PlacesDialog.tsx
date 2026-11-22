// Places dialog: every place in one table (name as a map link, rename, type, entrance and exit
// counts, delete) with a "Details" row per place for its entrance and exit roads (link and unlink)
// and its corner coordinates. It edits the zone draft through the same events the Zone_Drawing_Tool
// used (`zoneRenamed`, `zoneKindSet`, `zoneDeleted`, `zoneGatewayLinked`, `zoneGatewayUnlinked`,
// `zoneVertexOp`), each under its own permission. "Save places" sits next to Done while there are
// unsaved changes (`zoneSaveRequested`). Drawing a new place stays on the map, outside the dialog.
// Roles that cannot draw read the same table as text.
import { useId, useMemo, useState, type ReactElement } from 'react';
import { DEFAULT_GATEWAY_TOLERANCE_METERS, gatewayCandidateEdges } from '@simtj/geospatial';
import { buttonClass, CONTROL_CLASS } from '../../../shared';
import { trafficInputState } from '../demand/logic/traffic-inputs';
import { useEditorT } from '../i18n/editor-messages';
import { useEdgeName } from '../map/edge-name';
import { zoneDraftDirty } from '../session/editor-state';
import { zoneSaveBlock } from '../session/reduce-aux';
import { useAvailability, useDispatch, useEditorState } from '../session/store';
import { EditorDialog } from '../shared-ui/EditorDialog';
import { MapLink } from '../shared-ui/MapLink';
import { BODY_TEXT, LIST, MUTED_TEXT } from '../styles';
import { VertexListEditor } from './VertexListEditor';
import { ZoneSaveFailure } from './ZoneSaveFailure';
import type { ZoneDraftZone } from './zone-draft';
import { zoneCounts } from './zone-counts';

const TH_CLASS = 'border-b border-line-strong px-2 py-2 text-left text-xs font-semibold text-muted';
const TD_CLASS = 'border-b border-line px-2 py-2 align-middle';

/** True when the zone set can be edited here: the drawing permission and a loaded, matching zone set. */
export function useCanEditPlaces(): boolean {
  const state = useEditorState();
  const availability = useAvailability();
  return (
    availability['zones.draw'] &&
    state.load.kind === 'ready' &&
    state.area !== null &&
    (state.zones.kind === 'ready' || state.zones.kind === 'none') &&
    !state.zones.networkMismatch
  );
}

function GatewayLinker(props: {
  readonly zone: ZoneDraftZone;
  readonly options: readonly { readonly id: string; readonly label: string }[];
  readonly editable: boolean;
  readonly disabled: boolean;
}): ReactElement {
  const t = useEditorT();
  const dispatch = useDispatch();
  const availability = useAvailability();
  const edgeName = useEdgeName();
  const selectId = useId();
  const [choice, setChoice] = useState('');
  const { zone } = props;
  return (
    <div className="flex flex-col gap-2">
      <h4 className="m-0 text-sm font-semibold text-on-surface">
        {t('editor.places.roadsHeading')}
      </h4>
      {zone.gatewayEdgeIds.length === 0 ? (
        <p className={BODY_TEXT}>{t('editor.setup.entrances.noRoads', { zoneName: zone.name })}</p>
      ) : (
        <ul className={LIST} aria-label={t('editor.zones.gatewaysOf', { zoneName: zone.name })}>
          {zone.gatewayEdgeIds.map((edgeId) => (
            <li key={edgeId} className="flex flex-wrap items-center gap-2">
              <MapLink
                target={{ kind: 'edge', id: edgeId }}
                label={edgeName(edgeId)}
                rowKey={zone.zoneId}
              />
              {props.editable && availability['zones.unlinkGateway'] ? (
                <button
                  type="button"
                  className={buttonClass()}
                  disabled={props.disabled}
                  aria-label={t('editor.zones.tool.unlinkN', { edgeName: edgeName(edgeId) })}
                  onClick={() => {
                    dispatch({ type: 'zoneGatewayUnlinked', zoneId: zone.zoneId, edgeId });
                  }}
                >
                  {t('editor.zones.unlinkGateway')}
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {props.editable && availability['zones.linkGateway'] ? (
        <div className="flex flex-wrap items-end gap-2">
          <span className="flex flex-col gap-1">
            <label className="text-sm font-medium text-on-surface" htmlFor={selectId}>
              {t('editor.zones.tool.gatewayEdge')}
            </label>
            <select
              className={CONTROL_CLASS}
              id={selectId}
              value={choice}
              disabled={props.disabled}
              onChange={(e) => {
                setChoice(e.target.value);
              }}
            >
              <option value="">{t('editor.zones.tool.chooseEdge')}</option>
              {props.options.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.label} {t('editor.common.parenthetical', { text: o.id })}
                </option>
              ))}
            </select>
          </span>
          <button
            type="button"
            className={buttonClass()}
            disabled={props.disabled || choice === ''}
            onClick={() => {
              dispatch({ type: 'zoneGatewayLinked', zoneId: zone.zoneId, edgeId: choice });
              setChoice('');
            }}
          >
            {t('editor.zones.linkGateway')}
          </button>
        </div>
      ) : null}
    </div>
  );
}

/** The element to focus: the row asked for (its name field), else the first name field or button. */
export function pickPlacesFocus(body: HTMLElement, rowKey: string | null): HTMLElement | null {
  if (rowKey !== null) {
    const rows = Array.from(body.querySelectorAll<HTMLElement>('[data-row-key]'));
    const row = rows.find((r) => r.getAttribute('data-row-key') === rowKey);
    const found = row?.querySelector<HTMLElement>('input:not([disabled]), button');
    if (found != null) return found;
  }
  return body.querySelector<HTMLElement>('tbody input:not([disabled]), tbody button');
}

export function PlacesDialog(props: {
  /** A place id to focus, or null for the first row. */
  readonly rowKey: string | null;
  readonly onClose: () => void;
  readonly onLeaveForMap: (rowKey: string | null) => void;
}): ReactElement {
  const t = useEditorT();
  const state = useEditorState();
  const dispatch = useDispatch();
  const availability = useAvailability();
  const edgeName = useEdgeName();
  const editable = useCanEditPlaces();
  const [open, setOpen] = useState<ReadonlySet<string>>(
    () => new Set(props.rowKey === null ? [] : [props.rowKey]),
  );
  const zones = state.zones;
  const draft = zones.draft;
  const area = state.area;
  const saving = zones.save.kind === 'inFlight';
  const inputs = state.demand.draft?.trafficInputs ?? [];
  const dirty = zoneDraftDirty(state);
  const block = zoneSaveBlock(draft);
  const reasonId = useId();

  const edgeOptions = useMemo(() => {
    if (area === null) return [];
    const tolerance = zones.manifest?.gatewayToleranceMeters ?? DEFAULT_GATEWAY_TOLERANCE_METERS;
    return gatewayCandidateEdges(area.featureIndex, area.area.boundary, tolerance)
      .map((e) => ({ id: e.edgeId, label: edgeName(e.edgeId) }))
      .sort((a, b) => a.label.localeCompare(b.label, 'en') || a.id.localeCompare(b.id, 'en'));
    // `edgeName` changes identity every render; the area and tolerance are what the list depends on.
  }, [area, zones.manifest]);

  const saved = zones.zoneSet?.features ?? [];
  const countsOf = (z: ZoneDraftZone): { entrances: number; exits: number } => {
    const props = saved.find((f) => f.properties.zoneId === z.zoneId)?.properties;
    return zoneCounts(
      {
        zoneId: z.zoneId,
        kind: z.kind,
        sourceEdgeIds: props?.sourceEdgeIds ?? [],
        sinkEdgeIds: props?.sinkEdgeIds ?? [],
      },
      inputs,
    );
  };
  const toggle = (zoneId: string): void => {
    setOpen((current) => {
      const next = new Set(current);
      if (next.has(zoneId)) next.delete(zoneId);
      else next.add(zoneId);
      return next;
    });
  };

  const footer = availability['zones.save'] ? (
    <>
      {block !== null && dirty ? (
        <span id={reasonId} className={MUTED_TEXT}>
          {t(block === 'noZones' ? 'editor.zones.noZones' : 'editor.zones.nameRequired')}
        </span>
      ) : null}
      {dirty ? (
        <button
          type="button"
          className={buttonClass()}
          disabled={saving || block !== null}
          aria-describedby={block !== null ? reasonId : undefined}
          onClick={() => {
            dispatch({ type: 'zoneSaveRequested' });
          }}
        >
          {t('editor.zones.save')}
        </button>
      ) : null}
    </>
  ) : null;

  return (
    <EditorDialog
      name="places"
      title={t('editor.zones.heading')}
      onClose={props.onClose}
      onLeaveForMap={props.onLeaveForMap}
      pickFocus={(body) => pickPlacesFocus(body, props.rowKey)}
      footer={footer}
    >
      {editable ? null : <p className={BODY_TEXT}>{t('editor.places.readOnly')}</p>}
      {dirty ? <p className={BODY_TEXT}>{t('editor.zones.unsaved')}</p> : null}
      {saving ? (
        <p role="status" className={BODY_TEXT}>
          {t('editor.zones.tool.saving')}
        </p>
      ) : null}
      <ZoneSaveFailure />
      {draft.zones.length === 0 ? (
        <p className={BODY_TEXT}>{t('editor.zones.none')}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[40rem] border-collapse text-sm">
            <caption className="sr-only">{t('editor.zones.heading')}</caption>
            <thead>
              <tr>
                <th scope="col" className={TH_CLASS}>
                  {t('editor.places.column.place')}
                </th>
                <th scope="col" className={TH_CLASS}>
                  {t('editor.places.column.name')}
                </th>
                <th scope="col" className={TH_CLASS}>
                  {t('editor.places.column.kind')}
                </th>
                <th scope="col" className={TH_CLASS}>
                  {t('editor.places.column.roads')}
                </th>
                <th scope="col" className={TH_CLASS}>
                  {t('editor.places.column.actions')}
                </th>
              </tr>
            </thead>
            {draft.zones.map((zone) => {
              const counts = countsOf(zone);
              const label = zone.name === '' ? zone.zoneId : zone.name;
              const expanded = open.has(zone.zoneId);
              const detailsId = `places-details-${zone.zoneId}`;
              return (
                <tbody key={zone.zoneId}>
                  <tr data-row-key={zone.zoneId}>
                    <td className={TD_CLASS}>
                      <MapLink
                        target={{ kind: 'place', id: zone.zoneId }}
                        label={label}
                        rowKey={zone.zoneId}
                      />
                    </td>
                    <td className={TD_CLASS}>
                      {editable && availability['zones.name'] ? (
                        <>
                          <label className="sr-only" htmlFor={`place-name-${zone.zoneId}`}>
                            {t('editor.places.renameN', { name: label })}
                          </label>
                          <input
                            id={`place-name-${zone.zoneId}`}
                            className={CONTROL_CLASS}
                            type="text"
                            value={zone.name}
                            maxLength={120}
                            disabled={saving}
                            onChange={(e) => {
                              dispatch({
                                type: 'zoneRenamed',
                                zoneId: zone.zoneId,
                                name: e.target.value,
                              });
                            }}
                          />
                        </>
                      ) : (
                        zone.name
                      )}
                    </td>
                    <td className={TD_CLASS}>
                      {editable && availability['zones.kind'] ? (
                        <>
                          <label className="sr-only" htmlFor={`place-kind-${zone.zoneId}`}>
                            {t('editor.places.kindN', { name: label })}
                          </label>
                          <select
                            id={`place-kind-${zone.zoneId}`}
                            className={CONTROL_CLASS}
                            value={zone.kind}
                            disabled={saving}
                            onChange={(e) => {
                              dispatch({
                                type: 'zoneKindSet',
                                zoneId: zone.zoneId,
                                kind: e.target.value === 'SURROUNDING' ? 'SURROUNDING' : 'INTERNAL',
                              });
                            }}
                          >
                            <option value="INTERNAL">{t('editor.zones.kind.INTERNAL')}</option>
                            <option value="SURROUNDING">
                              {t('editor.zones.kind.SURROUNDING')}
                            </option>
                          </select>
                        </>
                      ) : (
                        t(`editor.zones.kind.${zone.kind}`)
                      )}
                    </td>
                    <td className={TD_CLASS}>
                      {t('editor.zones.badge', {
                        entrances: String(counts.entrances),
                        exits: String(counts.exits),
                      })}
                    </td>
                    <td className={TD_CLASS}>
                      <span className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          className={buttonClass()}
                          aria-expanded={expanded}
                          aria-controls={detailsId}
                          aria-label={t('editor.places.detailsN', { name: label })}
                          onClick={() => {
                            toggle(zone.zoneId);
                          }}
                        >
                          {t('editor.places.details')}
                        </button>
                        {editable && availability['zones.delete'] ? (
                          <button
                            type="button"
                            className={buttonClass()}
                            disabled={saving}
                            aria-label={t('editor.places.deleteN', { name: label })}
                            onClick={() => {
                              dispatch({ type: 'zoneDeleted', zoneId: zone.zoneId });
                            }}
                          >
                            {t('editor.places.delete')}
                          </button>
                        ) : null}
                      </span>
                    </td>
                  </tr>
                  {expanded ? (
                    <tr id={detailsId}>
                      <td colSpan={5} className="border-b border-line bg-sunken px-3 py-3">
                        <div className="flex flex-col gap-4">
                          {zone.kind === 'SURROUNDING' ? (
                            <GatewayLinker
                              zone={zone}
                              options={edgeOptions}
                              editable={editable}
                              disabled={saving}
                            />
                          ) : null}
                          {zone.kind === 'SURROUNDING'
                            ? null
                            : zone.gatewayEdgeIds.map((edgeId) => (
                                <p key={edgeId} className={BODY_TEXT}>
                                  {t('editor.zones.gatewayEntry', {
                                    gateway: t('editor.zones.gatewayLabel', {
                                      zoneName: zone.name,
                                    }),
                                    edgeName: edgeName(edgeId),
                                    state: t(
                                      `editor.trafficInput.state.${trafficInputState(inputs, edgeId)}`,
                                    ),
                                  })}
                                </p>
                              ))}
                          {editable && availability['zones.editVertices'] ? (
                            <div className="flex flex-col gap-2">
                              <h4 className="m-0 text-sm font-semibold text-on-surface">
                                {t('editor.places.cornersHeading')}
                              </h4>
                              <VertexListEditor zone={zone} />
                            </div>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              );
            })}
          </table>
        </div>
      )}
    </EditorDialog>
  );
}
