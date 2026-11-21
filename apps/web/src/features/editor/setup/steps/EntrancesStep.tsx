// Step 3, Entrances and exits (scenario-setup-ux R5). One group per place outside the study area;
// each road is named by street name and gets a three-way choice that maps to the Traffic_Input
// flags. A role without `demand.edit` sees the choice as text. Selecting a row selects the road on
// the map; selecting the road on the map (state.selection) scrolls to and focuses its row.
import { useEffect, useRef, type ReactElement } from 'react';
import { useT, type MessageKey } from '../../../../shared';
import { useEditorState } from '../../session/store';
import { ENTRANCE_CHOICES, choiceOf, countChoices, type EntranceChoice } from '../entrances/choice';
import type { SetupActions, SetupModel } from '../model/setup-model';
import { useMapFocusOptional } from '../focus/map-focus-context';
import { scrollIntoViewIfAble } from '../scroll';
import { TechnicalDetails } from '../TechnicalDetails';
const CHOICE_KEY: Readonly<Record<EntranceChoice, MessageKey>> = {
  enter: 'editor.setup.term.carsEnter',
  leave: 'editor.setup.term.carsLeave',
  both: 'editor.setup.entrances.both',
  none: 'editor.setup.entrances.none',
};
export interface EntrancesStepProps {
  readonly model: SetupModel;
  readonly actions: SetupActions;
  /** The user holds `demand.edit`. */
  readonly canEdit: boolean;
  /** True while a build is in flight (R7.3). */
  readonly locked?: boolean;
}
export function EntrancesStep(props: EntrancesStepProps): ReactElement {
  const t = useT();
  const { model, actions } = props;
  const session = useEditorState();
  const selection = session.selection;
  const edges = session.area?.context.edges;
  const rows = useRef(new Map<string, HTMLElement | null>());
  const hover = useMapFocusOptional();
  const outside = model.places.filter((p) => p.kind === 'SURROUNDING');
  // Map to list: a selected road scrolls its row into view and focuses it (R5.6).
  // Only a selection that changes while this step is open moves focus; opening the step with a
  // road already selected leaves focus on the step heading (R11.2).
  const seenSelection = useRef(selection);
  useEffect(() => {
    if (seenSelection.current === selection) return;
    seenSelection.current = selection;
    if (selection?.kind !== 'edge') return;
    // The map selects the canonical edge; its twin may be the one that is linked.
    const twin = edges?.get(selection.id)?.twinEdgeId ?? null;
    const row = rows.current.get(selection.id) ?? (twin === null ? null : rows.current.get(twin));
    if (row === undefined || row === null) return;
    scrollIntoViewIfAble(row);
    row.focus();
  }, [selection, edges]);
  const editable = props.canEdit && props.locked !== true;
  return (
    <div>
      <p>{t('editor.setup.entrances.lead')}</p>
      {model.available ? null : <p role="note">{t('editor.setup.stub.dataNotLoaded')}</p>}
      {outside.map((place) => {
        const { enters, leaves } = countChoices(place);
        return (
          <section key={place.zoneId} aria-label={place.name}>
            {/* The To do items "mark an entrance / an exit" for this place focus this heading. */}
            <h5 tabIndex={-1} data-setup-field={`entrance:${place.zoneId} exit:${place.zoneId}`}>
              {place.name}
            </h5>
            <p>
              {t('editor.setup.entrances.groupCount', {
                enters: String(enters),
                leaves: String(leaves),
              })}
            </p>
            {place.gateways.length === 0 ? (
              <p role="note">{t('editor.setup.entrances.groupNone')}</p>
            ) : null}
            {enters === 0 ? (
              <p role="note">{t('editor.setup.todo.entranceMissing', { zoneName: place.name })}</p>
            ) : null}
            {leaves === 0 ? (
              <p role="note">{t('editor.setup.todo.exitMissing', { zoneName: place.name })}</p>
            ) : null}
            <ul>
              {place.gateways.map((g) => {
                const current = choiceOf(g.direction);
                return (
                  <li
                    key={g.edgeId}
                    tabIndex={-1}
                    onFocus={() => {
                      hover?.setHover({ kind: 'gateway', edgeId: g.edgeId });
                    }}
                    onBlur={(event) => {
                      if (!event.currentTarget.contains(event.relatedTarget)) hover?.setHover(null);
                    }}
                    onMouseEnter={() => {
                      hover?.setHover({ kind: 'gateway', edgeId: g.edgeId });
                    }}
                    onMouseLeave={() => {
                      hover?.setHover(null);
                    }}
                    ref={(el) => {
                      rows.current.set(g.edgeId, el);
                    }}
                  >
                    {editable ? (
                      <fieldset>
                        <legend>
                          {t('editor.setup.entrances.roadChoice', { road: g.roadName })}
                        </legend>
                        {ENTRANCE_CHOICES.map((choice) => (
                          <label key={choice}>
                            <input
                              type="radio"
                              name={`ed-entrance-${g.edgeId}`}
                              checked={current === choice}
                              disabled={actions.chooseEntrance === undefined}
                              onChange={() => {
                                actions.chooseEntrance?.(g.edgeId, place.zoneId, choice);
                              }}
                            />
                            {t(CHOICE_KEY[choice])}
                          </label>
                        ))}
                      </fieldset>
                    ) : (
                      <p>
                        {t('editor.setup.entrances.readOnlyRow', {
                          road: g.roadName,
                          choice: t(CHOICE_KEY[current]),
                        })}
                      </p>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        actions.selectRoad?.(g.edgeId);
                      }}
                    >
                      {t('editor.setup.entrances.showRoad', { road: g.roadName })}
                    </button>
                    <TechnicalDetails>
                      <p>{t('editor.setup.entrances.technical', { roadId: g.edgeId })}</p>
                    </TechnicalDetails>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
