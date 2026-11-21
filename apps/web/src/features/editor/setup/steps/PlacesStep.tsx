// Step 2, Places (scenario-setup-ux R4). One card per place, with a badge, a one-line summary and a
// warning chip. Read-only for a role without `zones.manage`. Zone IDs and the TAZ term live in the
// card's Technical_Details. A role with `zones.manage` can add (by drawing on the map, or at the
// center and then editing corners), rename, change the kind of, delete and link roads to a place,
// and save the set. Every control is one session event; server errors show on the card by name.
import { useEffect, useId, useRef, useState, type ReactElement } from 'react';
import { ErrorMessage, useT } from '../../../../shared';
import { countChoices } from '../entrances/choice';
import type { SetupActions, SetupModel } from '../model/setup-model';
import type { PlaceVM } from '../model/types';
import { scrollIntoViewIfAble } from '../scroll';
import { SUMMARY_STYLE } from '../styles';
import { TechnicalDetails } from '../TechnicalDetails';

export interface PlacesStepProps {
  readonly model: SetupModel;
  readonly actions: SetupActions;
  /** The user holds `zones.manage`. */
  readonly canManage: boolean;
  readonly selectedZoneId?: string | null;
  /** True while a demand build is in flight: the places are read-only until it ends (R7.3). */
  readonly locked?: boolean;
}

/** One corner coordinate: committed on blur or Enter, so one typed value is one edit. */
function CornerInput(props: {
  readonly label: string;
  readonly value: number;
  readonly limit: number;
  readonly onCommit: (v: number) => void;
}): ReactElement {
  const t = useT();
  const id = useId();
  const [text, setText] = useState<string | null>(null);
  const shown = text ?? String(props.value);
  const parsed = Number(shown);
  const valid = shown.trim() !== '' && Number.isFinite(parsed) && Math.abs(parsed) <= props.limit;
  const commit = (): void => {
    if (text === null) return;
    if (valid) {
      if (parsed !== props.value) props.onCommit(parsed);
      setText(null);
    }
  };
  return (
    <span>
      <label htmlFor={id}>{props.label}</label>{' '}
      <input
        id={id}
        type="text"
        inputMode="decimal"
        value={shown}
        aria-invalid={!valid}
        aria-describedby={valid ? undefined : `${id}-err`}
        onChange={(event) => {
          setText(event.target.value);
        }}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') commit();
        }}
      />
      {valid ? null : (
        <span id={`${id}-err`} role="alert">
          {t('editor.setup.places.cornerBad')}
        </span>
      )}
    </span>
  );
}

function CornersEditor(props: {
  readonly place: PlaceVM;
  readonly actions: SetupActions;
}): ReactElement | null {
  const t = useT();
  const { place, actions } = props;
  const vertices = place.vertices;
  if (vertices === undefined || actions.editCorner === undefined) return null;
  const edit = actions.editCorner;
  return (
    <details>
      <summary style={SUMMARY_STYLE}>{t('editor.setup.places.corners')}</summary>
      <ol>
        {vertices.map((v, i) => {
          const n = String(i + 1);
          return (
            <li key={String(i)}>
              <CornerInput
                label={t('editor.setup.places.cornerLon', { n })}
                value={v[0]}
                limit={180}
                onCommit={(lon) => {
                  edit(place.zoneId, { kind: 'move', index: i, to: [lon, v[1]] });
                }}
              />{' '}
              <CornerInput
                label={t('editor.setup.places.cornerLat', { n })}
                value={v[1]}
                limit={90}
                onCommit={(lat) => {
                  edit(place.zoneId, { kind: 'move', index: i, to: [v[0], lat] });
                }}
              />{' '}
              <button
                type="button"
                disabled={i === 0}
                onClick={() => {
                  edit(place.zoneId, { kind: 'up', index: i });
                }}
              >
                {t('editor.setup.places.cornerUp', { n })}
              </button>{' '}
              <button
                type="button"
                disabled={i === vertices.length - 1}
                onClick={() => {
                  edit(place.zoneId, { kind: 'down', index: i });
                }}
              >
                {t('editor.setup.places.cornerDown', { n })}
              </button>{' '}
              <button
                type="button"
                disabled={vertices.length <= 3}
                onClick={() => {
                  edit(place.zoneId, { kind: 'remove', index: i });
                }}
              >
                {t('editor.setup.places.cornerRemove', { n })}
              </button>{' '}
              <button
                type="button"
                onClick={() => {
                  edit(place.zoneId, { kind: 'add', after: i });
                }}
              >
                {t('editor.setup.places.cornerAdd', { n })}
              </button>
            </li>
          );
        })}
      </ol>
      {vertices.length <= 3 ? <p role="note">{t('editor.setup.places.cornerMin')}</p> : null}
    </details>
  );
}

function PlaceEditor(props: {
  readonly place: PlaceVM;
  readonly model: SetupModel;
  readonly actions: SetupActions;
}): ReactElement {
  const t = useT();
  const { place, model, actions } = props;
  const nameId = useId();
  const road = model.zones.selectedRoad;
  const linkReason =
    place.kind !== 'SURROUNDING'
      ? t('editor.setup.places.linkInside')
      : road === null
        ? t('editor.setup.places.linkNone')
        : null;
  return (
    <div>
      {actions.renamePlace === undefined ? null : (
        <div>
          <label htmlFor={nameId}>{t('editor.setup.places.name')}</label>{' '}
          <input
            id={nameId}
            type="text"
            value={place.name}
            onChange={(event) => {
              actions.renamePlace?.(place.zoneId, event.target.value);
            }}
          />
        </div>
      )}
      {actions.setPlaceKind === undefined ? null : (
        <fieldset>
          <legend>{t('editor.setup.places.where')}</legend>
          {(['INTERNAL', 'SURROUNDING'] as const).map((kind) => (
            <label key={kind}>
              <input
                type="radio"
                name={`ed-place-kind-${place.zoneId}`}
                checked={place.kind === kind}
                onChange={() => {
                  actions.setPlaceKind?.(place.zoneId, kind);
                }}
              />
              {t(
                kind === 'INTERNAL'
                  ? 'editor.setup.places.badge.internal'
                  : 'editor.setup.places.badge.surrounding',
              )}
            </label>
          ))}
        </fieldset>
      )}
      {place.kind === 'SURROUNDING' && actions.linkSelectedRoad !== undefined ? (
        <div>
          <p>{t('editor.setup.places.roads', { name: place.name })}</p>
          {place.gateways.length === 0 ? (
            <p>{t('editor.setup.places.noRoads')}</p>
          ) : (
            <ul>
              {place.gateways.map((g) => (
                <li key={g.edgeId}>
                  {g.roadName}{' '}
                  <button
                    type="button"
                    onClick={() => {
                      actions.unlinkRoad?.(place.zoneId, g.edgeId);
                    }}
                  >
                    {t('editor.setup.places.unlinkRoad', { road: g.roadName, name: place.name })}
                  </button>
                </li>
              ))}
            </ul>
          )}
          <button
            type="button"
            disabled={linkReason !== null}
            aria-describedby={`${nameId}-link`}
            onClick={() => {
              actions.linkSelectedRoad?.(place.zoneId);
            }}
          >
            {t('editor.setup.places.linkRoad', { name: place.name })}
          </button>{' '}
          <span id={`${nameId}-link`}>{linkReason ?? (road === null ? '' : road.name)}</span>
        </div>
      ) : null}
      <CornersEditor place={place} actions={actions} />
      {actions.deletePlace === undefined ? null : (
        <button
          type="button"
          onClick={() => {
            actions.deletePlace?.(place.zoneId);
          }}
        >
          {t('editor.setup.places.delete', { name: place.name })}
        </button>
      )}
    </div>
  );
}

function SaveControls(props: {
  readonly model: SetupModel;
  readonly actions: SetupActions;
}): ReactElement | null {
  const t = useT();
  const { model, actions } = props;
  const z = model.zones;
  if (actions.savePlaces === undefined) return null;
  const reason = z.saving
    ? t('editor.setup.places.saving')
    : model.places.length === 0
      ? t('editor.setup.places.saveEmpty')
      : !z.unsaved
        ? t('editor.setup.places.saveNothing')
        : null;
  return (
    <div>
      <button
        type="button"
        data-setup-field="savePlaces"
        disabled={reason !== null}
        aria-describedby="ed-places-save-reason"
        onClick={actions.savePlaces}
      >
        {t('editor.setup.places.save')}
      </button>{' '}
      <span id="ed-places-save-reason">{reason}</span>
      {z.unsaved ? <p role="status">{t('editor.setup.places.unsaved')}</p> : null}
      {z.saveError === null ? null : (
        <div role="alert">
          <ErrorMessage error={z.saveError} />
          {z.saveError.envelope.retryable && actions.retrySavePlaces !== undefined ? (
            <button type="button" onClick={actions.retrySavePlaces}>
              {t('editor.setup.places.retry')}
            </button>
          ) : null}
        </div>
      )}
      {z.generalErrors.map((e, i) => (
        <p key={`${e.key}-${String(i)}`} role="alert">
          {t(e.key, e.params)}
        </p>
      ))}
    </div>
  );
}

function DrawingControls(props: {
  readonly corners: number;
  readonly actions: SetupActions;
}): ReactElement {
  const t = useT();
  const { corners, actions } = props;
  const short = corners < 3;
  return (
    <div role="group" aria-label={t('editor.setup.places.draw')}>
      <p role="status">{t('editor.setup.places.drawing', { n: String(corners) })}</p>
      <button
        type="button"
        disabled={short}
        aria-describedby="ed-places-draw-reason"
        onClick={actions.finishDrawing}
      >
        {t('editor.setup.places.drawFinish')}
      </button>{' '}
      <span id="ed-places-draw-reason">{short ? t('editor.setup.places.drawMin') : ''}</span>{' '}
      <button type="button" disabled={corners === 0} onClick={actions.undoDrawing}>
        {t('editor.setup.places.drawUndo')}
      </button>{' '}
      <button type="button" onClick={actions.cancelDrawing}>
        {t('editor.setup.places.drawCancel')}
      </button>
    </div>
  );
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
  const drawing = model.zones.drawing;
  const selectedId = props.selectedZoneId ?? model.zones.selectedZoneId;
  const locked = props.locked === true;
  // A build in flight reads the saved places, so they are shown read-only until it ends (R7.3).
  const canManage = props.canManage && !locked;
  const canEdit = canManage && model.available;
  return (
    <div>
      <p>{t('editor.setup.places.lead')}</p>
      {model.available ? null : <p role="note">{t('editor.setup.stub.dataNotLoaded')}</p>}
      {model.available && !model.zones.loadable ? (
        <p role="note">{t('editor.setup.places.notLoadable')}</p>
      ) : null}
      {locked && props.canManage ? <p role="note">{t('editor.setup.places.lockedBuild')}</p> : null}
      {drawing === null || locked ? null : <DrawingControls corners={drawing} actions={actions} />}
      {model.places.length === 0 ? (
        <div>
          {canManage ? (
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
          ) : locked ? null : (
            // The browser cannot read zone sets back (`loadable: false`), so an empty list says
            // only what this visit shows, never that nobody added places.
            <p>
              {t(
                model.zones.loadable
                  ? 'editor.setup.places.emptyReadOnly'
                  : 'editor.setup.places.emptyReadOnlyNotLoadable',
              )}
            </p>
          )}
        </div>
      ) : (
        <ul aria-label={t('editor.setup.places.listLabel')}>
          {model.places.map((place) => {
            const { enters, leaves } = countChoices(place);
            const cannotTrip = place.kind === 'SURROUNDING' && enters + leaves === 0;
            const err = model.zoneErrors[place.zoneId];
            const selected = selectedId === place.zoneId;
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
                {canEdit ? <PlaceEditor place={place} model={model} actions={actions} /> : null}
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
      {canManage && model.places.length > 0 && drawing === null ? (
        <div>
          <button
            type="button"
            disabled={actions.addPlace === undefined}
            aria-describedby="ed-places-add-reason2"
            onClick={actions.addPlace}
          >
            {t(
              actions.drawPlace === undefined
                ? 'editor.setup.places.add'
                : 'editor.setup.places.addCenter',
            )}
          </button>{' '}
          {actions.addPlace === undefined ? (
            <span id="ed-places-add-reason2">{t('editor.setup.stub.drawing')}</span>
          ) : null}
        </div>
      ) : null}
      {canEdit && drawing === null && actions.drawPlace !== undefined ? (
        <div>
          <button type="button" onClick={actions.drawPlace}>
            {t('editor.setup.places.draw')}
          </button>
        </div>
      ) : null}
      {canEdit ? <SaveControls model={model} actions={actions} /> : null}
    </div>
  );
}
