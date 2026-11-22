// Zone_Drawing_Tool (Requirements 20.2 to 20.19). Rendered only with `zones.draw` (Admin, 20.2).
// "Draw zone" adds one vertex per map click and closes the polygon with Enter or "Finish zone"
// (20.4); every vertex is also editable as text in the Vertex_List_Editor, which is the keyboard path.
// "Link gateway road segment" takes the road segment selected on the map (the Spatial_Lookup) or one
// chosen from the list. The list holds `gatewayCandidateEdges` within the Gateway_Tolerance of the
// study area box (the manifest's tolerance, else the default); the Zone_Set_Service still checks it.
import { BODY_TEXT, FIELD_ROW, LEGEND, LIST, PANEL_HEADING } from '../styles';
import { useId, useMemo, useState, type ReactElement } from 'react';
import { DEFAULT_GATEWAY_TOLERANCE_METERS, gatewayCandidateEdges } from '@simtj/geospatial';
import { ErrorMessage, buttonClass, CONTROL_CLASS } from '../../../shared';
import { useEdgeName } from '../map/edge-name';
import { useEditorT } from '../i18n/editor-messages';
import { zoneSaveBlock } from '../session/reduce-aux';
import { zoneDraftDirty } from '../session/editor-state';
import { useAvailability, useDispatch, useEditorState } from '../session/store';
import { VertexListEditor } from './VertexListEditor';
import { zoneSetErrorRows } from './zone-errors';

export function ZoneDrawingTool(): ReactElement | null {
  const t = useEditorT();
  const state = useEditorState();
  const dispatch = useDispatch();
  const availability = useAvailability();
  const zoneSelectId = useId();
  const nameId = useId();
  const kindId = useId();
  const edgeSelectId = useId();
  const reasonId = useId();
  const [edgeChoice, setEdgeChoice] = useState('');
  const edgeName = useEdgeName();
  const zones = state.zones;
  const area = state.area;
  const edges = useMemo(() => {
    if (area === null) return [];
    const tolerance = zones.manifest?.gatewayToleranceMeters ?? DEFAULT_GATEWAY_TOLERANCE_METERS;
    return gatewayCandidateEdges(area.featureIndex, area.area.boundary, tolerance).map(
      (e) => e.edgeId,
    );
  }, [area, zones.manifest]);
  const edgeOptions = edges
    .map((id) => ({ id, label: edgeName(id) }))
    .sort((a, b) => a.label.localeCompare(b.label, 'en') || a.id.localeCompare(b.id, 'en'));
  if (!availability['zones.draw'] || state.load.kind !== 'ready' || area === null) return null;
  if (zones.kind !== 'ready' && zones.kind !== 'none') return null;
  if (zones.networkMismatch) return null;

  const saving = zones.save.kind === 'inFlight';
  const draft = zones.draft;
  const selected = draft.zones.find((z) => z.zoneId === zones.selectedZoneId) ?? null;
  const block = zoneSaveBlock(draft);
  const dirty = zoneDraftDirty(state);
  const mapSelectedEdge = state.selection?.kind === 'edge' ? state.selection.id : null;
  const rows = zones.save.kind === 'failed' ? zoneSetErrorRows(zones.saveFieldErrors, draft) : [];

  return (
    <section
      aria-labelledby="ed-zone-tool-h"
      onKeyDown={(e) => {
        if (zones.drawing && e.key === 'Enter' && !(e.target instanceof HTMLInputElement)) {
          e.preventDefault();
          dispatch({ type: 'zoneDrawFinished' });
        }
      }}
    >
      <h3 className={PANEL_HEADING} id="ed-zone-tool-h">
        {t('editor.zones.tool.heading')}
      </h3>
      {dirty ? <p className={BODY_TEXT}>{t('editor.zones.unsaved')}</p> : null}
      <button
        type="button"
        className={buttonClass()}
        aria-pressed={zones.drawing}
        data-setup-field="addPlace"
        disabled={saving}
        onClick={() => {
          dispatch({ type: 'zoneDrawToggled' });
        }}
      >
        {zones.drawing ? t('editor.zones.tool.cancelDraw') : t('editor.zones.draw')}
      </button>
      {zones.drawing ? (
        <div>
          <p className={BODY_TEXT}>{t('editor.zones.tool.drawing')}</p>
          <p role="status" className={BODY_TEXT}>
            {t('editor.zones.tool.pending', { count: String(zones.pending.length) })}
          </p>
          <button
            type="button"
            className={buttonClass()}
            onClick={() => {
              dispatch({ type: 'zoneDrawFinished' });
            }}
          >
            {t('editor.zones.tool.finish')}
          </button>
        </div>
      ) : null}
      {draft.zones.length > 0 ? (
        <div className={FIELD_ROW}>
          <label className="text-sm font-medium text-on-surface" htmlFor={zoneSelectId}>
            {t('editor.zones.tool.zoneLabel')}
          </label>{' '}
          <select
            className={CONTROL_CLASS}
            id={zoneSelectId}
            value={zones.selectedZoneId ?? ''}
            onChange={(e) => {
              if (e.target.value !== '')
                dispatch({ type: 'zoneHighlighted', zoneId: e.target.value });
            }}
          >
            <option value="">{t('editor.zones.tool.chooseZone')}</option>
            {draft.zones.map((z) => (
              <option key={z.zoneId} value={z.zoneId}>
                {z.name === '' ? z.zoneId : z.name}
              </option>
            ))}
          </select>
        </div>
      ) : null}
      {selected === null ? null : (
        <fieldset disabled={saving}>
          <legend className={LEGEND}>
            {selected.name === '' ? selected.zoneId : selected.name}
          </legend>
          {availability['zones.name'] ? (
            <div className={FIELD_ROW}>
              <label className="text-sm font-medium text-on-surface" htmlFor={nameId}>
                {t('editor.zones.name')}
              </label>{' '}
              <input
                className={CONTROL_CLASS}
                id={nameId}
                type="text"
                value={selected.name}
                maxLength={120}
                onChange={(e) => {
                  dispatch({ type: 'zoneRenamed', zoneId: selected.zoneId, name: e.target.value });
                }}
              />
            </div>
          ) : null}
          {availability['zones.kind'] ? (
            <div className={FIELD_ROW}>
              <label className="text-sm font-medium text-on-surface" htmlFor={kindId}>
                {t('editor.zones.kind')}
              </label>{' '}
              <select
                className={CONTROL_CLASS}
                id={kindId}
                value={selected.kind}
                onChange={(e) => {
                  dispatch({
                    type: 'zoneKindSet',
                    zoneId: selected.zoneId,
                    kind: e.target.value === 'SURROUNDING' ? 'SURROUNDING' : 'INTERNAL',
                  });
                }}
              >
                <option value="INTERNAL">{t('editor.zones.kind.INTERNAL')}</option>
                <option value="SURROUNDING">{t('editor.zones.kind.SURROUNDING')}</option>
              </select>
            </div>
          ) : null}
          <details>
            <summary className="cursor-pointer text-sm font-medium text-on-surface">
              {t('editor.v2.zones.vertices.advanced')}
            </summary>
            <VertexListEditor zone={selected} />
          </details>
          {selected.kind === 'SURROUNDING' && availability['zones.linkGateway'] ? (
            <div className={FIELD_ROW}>
              <label className="text-sm font-medium text-on-surface" htmlFor={edgeSelectId}>
                {t('editor.zones.tool.gatewayEdge')}
              </label>{' '}
              <select
                className={CONTROL_CLASS}
                id={edgeSelectId}
                value={edgeChoice !== '' ? edgeChoice : (mapSelectedEdge ?? '')}
                onChange={(e) => {
                  setEdgeChoice(e.target.value);
                }}
              >
                <option value="">{t('editor.zones.tool.chooseEdge')}</option>
                {edgeOptions.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.label} {t('editor.common.parenthetical', { text: e.id })}
                  </option>
                ))}
              </select>{' '}
              <button
                type="button"
                className={buttonClass()}
                onClick={() => {
                  const edgeId = edgeChoice !== '' ? edgeChoice : mapSelectedEdge;
                  if (edgeId !== null && edgeId !== '') {
                    dispatch({ type: 'zoneGatewayLinked', zoneId: selected.zoneId, edgeId });
                    setEdgeChoice('');
                  }
                }}
              >
                {t('editor.zones.linkGateway')}
              </button>
              <ul className={LIST}>
                {selected.gatewayEdgeIds.map((edgeId) => (
                  <li key={edgeId} className="py-0.5">
                    {edgeName(edgeId)}{' '}
                    {availability['zones.unlinkGateway'] ? (
                      <button
                        type="button"
                        className={buttonClass()}
                        aria-label={t('editor.zones.tool.unlinkN', { edgeName: edgeName(edgeId) })}
                        onClick={() => {
                          dispatch({
                            type: 'zoneGatewayUnlinked',
                            zoneId: selected.zoneId,
                            edgeId,
                          });
                        }}
                      >
                        {t('editor.zones.unlinkGateway')}
                      </button>
                    ) : null}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {availability['zones.delete'] ? (
            <button
              type="button"
              className={buttonClass()}
              onClick={() => {
                dispatch({ type: 'zoneDeleted', zoneId: selected.zoneId });
              }}
            >
              {t('editor.zones.delete')}
            </button>
          ) : null}
        </fieldset>
      )}
      {availability['zones.save'] ? (
        <div>
          <button
            type="button"
            className={buttonClass()}
            disabled={saving || block !== null || !dirty}
            aria-describedby={block !== null ? reasonId : undefined}
            onClick={() => {
              dispatch({ type: 'zoneSaveRequested' });
            }}
          >
            {t('editor.zones.save')}
          </button>
          {block === null ? null : (
            <span id={reasonId}>
              {' '}
              {t(block === 'noZones' ? 'editor.zones.noZones' : 'editor.zones.nameRequired')}
            </span>
          )}
          {saving ? (
            <p role="status" className={BODY_TEXT}>
              {t('editor.zones.tool.saving')}
            </p>
          ) : null}
        </div>
      ) : null}
      {zones.save.kind === 'failed' ? (
        <div>
          {rows.length > 0 ? (
            <ul role="alert">
              {rows.map((row, i) => (
                <li key={`${row.path}:${String(i)}`}>
                  {row.key === null
                    ? t('editor.zones.error.generic', {
                        zoneName: row.zoneName ?? '',
                        code: row.code,
                      })
                    : t(row.key, {
                        zoneName: row.zoneName ?? '',
                        edgeId: row.params['edgeId'] ?? '',
                        maxZones: row.params['maxZones'] ?? '',
                      })}
                </li>
              ))}
            </ul>
          ) : null}
          <ErrorMessage
            error={zones.save.error}
            knownFieldPaths={new Set(zones.saveFieldErrors.map((f) => f.path))}
            onRetry={() => {
              dispatch({ type: 'zoneSaveRetry' });
            }}
          />
          <button
            type="button"
            className={buttonClass()}
            onClick={() => {
              dispatch({ type: 'zoneSaveDismissed' });
            }}
          >
            {t('editor.save.dismiss')}
          </button>
        </div>
      ) : null}
    </section>
  );
}
