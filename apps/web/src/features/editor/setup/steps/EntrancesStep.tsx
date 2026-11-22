// Step 3, Entrances and exits (scenario-setup-ux R5). For each place outside the area, one choice per
// linked road: "Cars enter here", "Cars leave here", "Both" or "Not used". It is a presentation of
// the same `trafficInputSet` event the Traffic_Input_Editor sends (SOURCE, SINK, BOTH, none), under
// the same permissions (`trafficInput.*`). The checkbox editor stays in the Advanced section.
import type { ReactElement } from 'react';
import { buttonClass } from '../../../../shared';
import { useEditorT } from '../../i18n/editor-messages';
import { useEdgeName } from '../../map/edge-name';
import { setFocusedGateway } from '../../map/gateway-focus';
import { useAvailability, useDispatch, useEditorState } from '../../session/store';
import { BODY_TEXT, FIELDSET, LEGEND, LIST, MUTED_TEXT, RADIO_LABEL } from '../../styles';
import { zoneCounts } from '../../zones/zone-counts';
import {
  ENTRANCE_CHOICES,
  choiceOf,
  flagsOf,
  surroundingInputs,
  type EntranceChoice,
} from '../entrances/choice';
import { fieldTarget } from '../focus-field';
import { useSetupFocus } from '../focus/setup-focus';
import { placesOf } from '../model/places';
import { surroundingNeeds } from '../progress/derive-setup-progress';
import { TechnicalDetails } from '../TechnicalDetails';
const CHOICE_LABEL = {
  enter: 'editor.setup.term.carsEnter',
  leave: 'editor.setup.term.carsLeave',
  both: 'editor.setup.entrances.both',
  none: 'editor.setup.entrances.none.choice',
} as const;
export function EntrancesStep(): ReactElement {
  const t = useEditorT();
  const state = useEditorState();
  const dispatch = useDispatch();
  const availability = useAvailability();
  const edgeName = useEdgeName();
  const { reveal } = useSetupFocus();
  const places = placesOf(state);
  const outside = places.filter((p) => p.kind === 'SURROUNDING');
  const draft = state.demand.draft;
  const needs = new Map(
    surroundingInputs(places, draft?.rows.map((r) => r.cell) ?? []).map((s) => [
      s.zoneId,
      surroundingNeeds(s),
    ]),
  );
  const canEdit =
    availability['trafficInput.source'] && availability['trafficInput.sink'] && !state.projectGone;
  const busy = state.demand.build.kind === 'inFlight' || state.demand.build.kind === 'polling';
  const inputs = draft?.trafficInputs ?? [];
  return (
    <>
      <p className={BODY_TEXT}>{t('editor.setup.entrances.lead')}</p>
      {canEdit ? null : <p className={BODY_TEXT}>{t('editor.demand.readOnly')}</p>}
      {outside.length === 0 ? (
        <p className={BODY_TEXT}>{t('editor.setup.entrances.noPlaces')}</p>
      ) : null}
      <ul className={LIST}>
        {outside.map((place) => {
          const zone = state.zones.zoneSet?.features.find(
            (f) => f.properties.zoneId === place.zoneId,
          );
          const counts = zone === undefined ? null : zoneCounts(zone.properties, inputs);
          const need = needs.get(place.zoneId);
          return (
            <li key={place.zoneId} className="flex min-w-0 flex-col gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <strong className="text-sm text-on-surface">{place.name}</strong>
                {counts === null ? null : (
                  <span className={MUTED_TEXT}>
                    {t('editor.zones.badge', {
                      entrances: String(counts.entrances),
                      exits: String(counts.exits),
                    })}
                  </span>
                )}
                <button
                  type="button"
                  className={buttonClass()}
                  onClick={() => {
                    dispatch({ type: 'zoneHighlighted', zoneId: place.zoneId });
                  }}
                >
                  {t('editor.setup.entrances.show', { zoneName: place.name })}
                </button>
              </div>
              {need?.entrance === true ? (
                <p role="note" className={BODY_TEXT}>
                  {t('editor.setup.entrances.warnEnter', { zoneName: place.name })}
                </p>
              ) : null}
              {need?.exit === true ? (
                <p role="note" className={BODY_TEXT}>
                  {t('editor.setup.entrances.warnLeave', { zoneName: place.name })}
                </p>
              ) : null}
              {place.gateways.length === 0 ? (
                <div className="flex flex-wrap items-center gap-2">
                  <p
                    className={BODY_TEXT}
                    tabIndex={-1}
                    data-setup-field={`entrance:${place.zoneId} exit:${place.zoneId}`}
                  >
                    {t('editor.setup.entrances.noRoads', { zoneName: place.name })}
                  </p>
                  <button
                    type="button"
                    className={buttonClass()}
                    onClick={() => {
                      reveal({ step: 'places', focus: fieldTarget('addPlace') });
                    }}
                  >
                    {t('editor.setup.goTo', { step: t('editor.setup.step.places') })}
                  </button>
                </div>
              ) : null}
              {place.gateways.map((g, index) => {
                const choice = choiceOf(g.direction);
                const name = edgeName(g.edgeId);
                if (!canEdit) {
                  return (
                    <p key={g.edgeId} className={BODY_TEXT}>
                      {t('editor.common.labelValue', {
                        label: name,
                        value: t(CHOICE_LABEL[choice]),
                      })}
                    </p>
                  );
                }
                return (
                  <fieldset
                    key={g.edgeId}
                    className={FIELDSET}
                    disabled={busy}
                    onFocus={() => {
                      setFocusedGateway({ edgeId: g.edgeId, zoneId: place.zoneId });
                    }}
                    onBlur={() => {
                      setFocusedGateway(null);
                    }}
                  >
                    <legend className={LEGEND}>
                      {t('editor.setup.entrances.road', { edgeName: name, zoneName: place.name })}
                    </legend>
                    {ENTRANCE_CHOICES.map((c: EntranceChoice, i) => (
                      <label key={c} className={RADIO_LABEL}>
                        <input
                          type="radio"
                          name={`entrance-${place.zoneId}-${g.edgeId}`}
                          checked={choice === c}
                          data-setup-field={
                            index === 0 && i === 0
                              ? `entrance:${place.zoneId} exit:${place.zoneId}`
                              : undefined
                          }
                          onChange={() => {
                            dispatch({
                              type: 'trafficInputSet',
                              edgeId: g.edgeId,
                              zoneId: place.zoneId,
                              ...flagsOf(c),
                            });
                          }}
                        />
                        {t(CHOICE_LABEL[c])}
                      </label>
                    ))}
                  </fieldset>
                );
              })}
            </li>
          );
        })}
      </ul>
      <TechnicalDetails>
        <span>{t('editor.setup.technical.gateways')}</span>
      </TechnicalDetails>
    </>
  );
}
