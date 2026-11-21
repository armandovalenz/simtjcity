// Step 2, Places (scenario-setup-ux R4). One card per place, with a badge, a one-line summary and a
// warning chip. Read-only for a role without `zones.manage`. Zone IDs and the TAZ term live in the
// card's Technical_Details. Drawing a place needs the zone drawing tool of 2d-editor task 17, which
// does not exist yet: the "Add place" control then shows a visible reason instead of acting.
import { useEffect, useRef, type ReactElement } from 'react';
import { useT } from '../../../../shared';
import { countChoices } from '../entrances/choice';
import type { SetupActions, SetupModel } from '../model/setup-model';
import { scrollIntoViewIfAble } from '../scroll';
import { TechnicalDetails } from '../TechnicalDetails';
export interface PlacesStepProps {
  readonly model: SetupModel;
  readonly actions: SetupActions;
  /** The user holds `zones.manage`. */
  readonly canManage: boolean;
  readonly selectedZoneId?: string | null;
}
export function PlacesStep(props: PlacesStepProps): ReactElement {
  const t = useT();
  const { model, actions } = props;
  const errorRefs = useRef(new Map<string, HTMLLIElement | null>());
  // A server error on a card scrolls that card into view (R4.7).
  const errorIds = Object.keys(model.zoneErrors).join(',');
  useEffect(() => {
    const first = Object.keys(model.zoneErrors)[0];
    if (first !== undefined) scrollIntoViewIfAble(errorRefs.current.get(first));
  }, [errorIds, model.zoneErrors]);
  return (
    <div>
      <p>{t('editor.setup.places.lead')}</p>
      {model.available ? null : <p role="note">{t('editor.setup.stub.dataNotLoaded')}</p>}
      {model.places.length === 0 ? (
        <div>
          {props.canManage ? (
            <>
              <button
                type="button"
                data-setup-field="addPlace"
                disabled={actions.addPlace === undefined}
                aria-describedby="ed-places-add-reason"
                onClick={actions.addPlace}
              >
                {t('editor.setup.places.empty')}
              </button>{' '}
              {actions.addPlace === undefined ? (
                <span id="ed-places-add-reason">{t('editor.setup.stub.drawing')}</span>
              ) : null}
            </>
          ) : (
            <p>{t('editor.setup.places.emptyReadOnly')}</p>
          )}
        </div>
      ) : (
        <ul aria-label={t('editor.setup.places.listLabel')}>
          {model.places.map((place) => {
            const { enters, leaves } = countChoices(place);
            const cannotTrip = place.kind === 'SURROUNDING' && enters + leaves === 0;
            const err = model.zoneErrors[place.zoneId];
            const selected = props.selectedZoneId === place.zoneId;
            return (
              <li
                key={place.zoneId}
                aria-current={selected ? 'true' : undefined}
                ref={(el) => {
                  errorRefs.current.set(place.zoneId, el);
                }}
              >
                <h5>{place.name}</h5>
                <p>
                  {place.kind === 'INTERNAL'
                    ? t('editor.setup.places.badge.internal')
                    : t('editor.setup.places.badge.surrounding')}
                </p>
                <p>
                  {t('editor.setup.places.cardSummary', {
                    enters: String(enters),
                    leaves: String(leaves),
                  })}
                </p>
                {cannotTrip ? <p role="note">{t('editor.setup.places.warning')}</p> : null}
                {err === undefined ? null : (
                  <p role="alert">
                    {t('editor.setup.places.errorOnCard', {
                      name: place.name,
                      message: t(err.key, err.params),
                    })}
                  </p>
                )}
                <button
                  type="button"
                  aria-pressed={selected}
                  onClick={() => {
                    actions.selectPlace?.(place.zoneId);
                  }}
                >
                  {t('editor.setup.places.show', { name: place.name })}
                </button>
                <TechnicalDetails>
                  <p>
                    {t('editor.setup.places.technical', {
                      zoneSetId: model.zoneSetRevisionId ?? '',
                      zoneId: place.zoneId,
                    })}
                  </p>
                </TechnicalDetails>
              </li>
            );
          })}
        </ul>
      )}
      {props.canManage && model.places.length > 0 ? (
        <div>
          <button
            type="button"
            disabled={actions.addPlace === undefined}
            aria-describedby="ed-places-add-reason2"
            onClick={actions.addPlace}
          >
            {t('editor.setup.places.add')}
          </button>{' '}
          {actions.addPlace === undefined ? (
            <span id="ed-places-add-reason2">{t('editor.setup.stub.drawing')}</span>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
