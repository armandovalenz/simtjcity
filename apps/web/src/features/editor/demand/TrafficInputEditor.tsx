// Traffic_Input_Editor (Requirements 21.3 to 21.7). For `demand.edit` (Admin, Scenario Admin): per
// Gateway_Edge of a Surrounding_Zone, "Traffic enters (source)" and "Traffic leaves (sink)"
// checkboxes and "Remove traffic input". Other roles see the state as text and the read-only note;
// no control exists in their DOM (21.7).
import { BODY_TEXT, LEGEND, LIST, PANEL_SECTION, PANEL_SUBHEADING } from '../styles';
import { buttonClass } from '../../../shared';
import type { ReactElement } from 'react';
import { trafficInputState } from './logic/traffic-inputs';
import { useEditorT } from '../i18n/editor-messages';
import { useAvailability, useDispatch, useEditorState } from '../session/store';

export function TrafficInputEditor(): ReactElement | null {
  const t = useEditorT();
  const state = useEditorState();
  const dispatch = useDispatch();
  const availability = useAvailability();
  const zoneSet = state.zones.networkMismatch ? null : state.zones.zoneSet;
  const draft = state.demand.draft;
  if (zoneSet === null || draft === null) return null;
  const canEdit =
    availability['trafficInput.source'] && availability['trafficInput.sink'] && !state.projectGone;
  const busy = state.demand.build.kind === 'inFlight' || state.demand.build.kind === 'polling';
  const edgeName = (id: string): string => state.area?.context.edges.get(id)?.name ?? id;
  const gateways = zoneSet.features.flatMap((zone) =>
    zone.properties.kind === 'SURROUNDING'
      ? zone.properties.gatewayEdgeIds.map((edgeId) => ({ edgeId, zone: zone.properties }))
      : [],
  );

  return (
    <section className={PANEL_SECTION} aria-labelledby="ed-traffic-input-h">
      <h4 className={PANEL_SUBHEADING} id="ed-traffic-input-h">
        {t('editor.trafficInput.heading')}
      </h4>
      {canEdit ? null : <p className={BODY_TEXT}>{t('editor.demand.readOnly')}</p>}
      {gateways.length === 0 ? <p className={BODY_TEXT}>{t('editor.trafficInput.none')}</p> : null}
      <ul className={LIST}>
        {gateways.map(({ edgeId, zone }) => {
          const stateNow = trafficInputState(draft.trafficInputs, edgeId);
          const source = stateNow === 'SOURCE' || stateNow === 'BOTH';
          const sink = stateNow === 'SINK' || stateNow === 'BOTH';
          const name = edgeName(edgeId);
          const set = (next: { source: boolean; sink: boolean }): void => {
            dispatch({ type: 'trafficInputSet', edgeId, zoneId: zone.zoneId, ...next });
          };
          return (
            <li key={`${zone.zoneId}:${edgeId}`}>
              {canEdit ? null : (
                <span>
                  {t('editor.trafficInput.gateway', { edgeName: name, zoneName: zone.name })}
                </span>
              )}
              {canEdit ? (
                <fieldset disabled={busy}>
                  <legend className={LEGEND}>
                    {t('editor.trafficInput.gateway', { edgeName: name, zoneName: zone.name })}
                  </legend>
                  <label>
                    <input
                      type="checkbox"
                      checked={source}
                      onChange={(e) => {
                        set({ source: e.target.checked, sink });
                      }}
                    />{' '}
                    {t('editor.trafficInput.source')}
                  </label>{' '}
                  <label>
                    <input
                      type="checkbox"
                      checked={sink}
                      onChange={(e) => {
                        set({ source, sink: e.target.checked });
                      }}
                    />{' '}
                    {t('editor.trafficInput.sink')}
                  </label>{' '}
                  <span>
                    {t('editor.common.labelValue', {
                      label: t('editor.trafficInput.zone'),
                      value: zone.name,
                    })}
                  </span>{' '}
                  {stateNow === 'NONE' ? null : (
                    <button
                      type="button"
                      className={buttonClass()}
                      onClick={() => {
                        set({ source: false, sink: false });
                      }}
                    >
                      {t('editor.trafficInput.remove')}
                    </button>
                  )}
                </fieldset>
              ) : (
                <span> {t(`editor.trafficInput.state.${stateNow}`)}</span>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
