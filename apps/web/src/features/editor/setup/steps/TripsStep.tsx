// Step 4, Trips (scenario-setup-ux R6). A Simple and an Advanced view over ONE `DemandDraft`: the
// views never keep a copy, so switching them cannot lose data. Starter values fill unedited cells
// with labeled example assumptions. The time of day section and the full OD table of 2d-editor
// Requirement 22 are only partly built (see the notes in the report): the Advanced view is a basic
// table of the cells, and the time of day is shown read-only.
import { VEHICLE_CLASSES, type OdCell } from '@simtj/contracts';
import { useId, useState, type ReactElement } from 'react';
import { useT, type MessageKey } from '../../../../shared';
import { useEditorState } from '../../session/store';
import type { SetupActions, SetupModel } from '../model/setup-model';
import { odKey, type DemandDraft } from '../model/types';
import { starterCells } from '../starter-values';
import { TechnicalDetails } from '../TechnicalDetails';
import {
  nearCap,
  removeCell,
  setCellVolume,
  simpleRows,
  totalTrips,
  type TripsView,
} from '../trips/simple-view';
import { validateVolume, type VolumeError } from '../trips/validate-volume';
import { SUMMARY_STYLE } from '../styles';
/** `MAX_VEHICLES_PER_HOUR_PER_CELL` of the contract; the caller may pass the imported value. */
export const DEFAULT_MAX_VPH = 10_000;
const VEHICLE_KEY: Readonly<Record<OdCell['vehicleClass'], MessageKey>> = {
  passenger: 'editor.setup.vehicle.passenger',
  taxi: 'editor.setup.vehicle.taxi',
  motorcycle: 'editor.setup.vehicle.motorcycle',
  delivery: 'editor.setup.vehicle.delivery',
  truck: 'editor.setup.vehicle.truck',
  trailer: 'editor.setup.vehicle.trailer',
  coach: 'editor.setup.vehicle.coach',
  bicycle: 'editor.setup.vehicle.bicycle',
};
const ERROR_KEY: Readonly<Record<VolumeError, MessageKey>> = {
  notInteger: 'editor.setup.trips.errorNotInteger',
  negative: 'editor.setup.trips.errorNegative',
  tooLarge: 'editor.setup.trips.errorTooLarge',
};
export interface TripsStepProps {
  readonly model: SetupModel;
  readonly actions: SetupActions;
  /** The user holds `demand.edit` (`od.cells`). */
  readonly canEdit: boolean;
  readonly locked?: boolean;
  readonly maxVehiclesPerHour?: number;
  /** Controlled view, so the choice survives a step switch; defaults to a local one. */
  readonly view?: TripsView;
  readonly onViewChange?: (view: TripsView) => void;
}
function Field(props: {
  readonly label: string;
  readonly value: number;
  readonly max: number;
  readonly disabled: boolean;
  readonly onCommit: (vph: number) => void;
}): ReactElement {
  const t = useT();
  const id = useId();
  const [text, setText] = useState<string | null>(null);
  const shown = text ?? String(props.value);
  const result = validateVolume(shown, props.max);
  const error = result.ok ? null : result.error;
  return (
    <span>
      <label htmlFor={id}>{props.label}</label>{' '}
      <input
        id={id}
        type="text"
        inputMode="numeric"
        value={shown}
        disabled={props.disabled}
        aria-invalid={error !== null}
        aria-describedby={error === null ? undefined : `${id}-err`}
        onChange={(event) => {
          setText(event.target.value);
          const r = validateVolume(event.target.value, props.max);
          if (r.ok) props.onCommit(r.value);
        }}
        onBlur={() => {
          if (error === null) setText(null);
        }}
      />
      {error === null ? null : (
        <span id={`${id}-err`} role="alert">
          {t(ERROR_KEY[error], { max: String(props.max) })}
        </span>
      )}
    </span>
  );
}
export function TripsStep(props: TripsStepProps): ReactElement {
  const t = useT();
  const { model, actions } = props;
  const select = useEditorState().selection;
  const [localView, setLocalView] = useState<TripsView>('simple');
  const view = props.view ?? localView;
  const setView = (v: TripsView): void => {
    setLocalView(v);
    props.onViewChange?.(v);
  };
  const [from, setFrom] = useState<string | null>(null);
  const [otherTypes, setOtherTypes] = useState(false);
  const [starterNote, setStarterNote] = useState(false);
  const max = props.maxVehiclesPerHour ?? DEFAULT_MAX_VPH;
  const editable = props.canEdit && props.locked !== true && actions.changeDraft !== undefined;
  const draft = model.draft;
  const places = model.places;
  const fromId = from ?? places[0]?.zoneId ?? null;
  const total = totalTrips(draft, model.hours);
  const change = (next: DemandDraft, editedKeys?: readonly string[]): void => {
    actions.changeDraft?.(next, editedKeys ?? model.edited);
  };
  const edit = (f: string, to: string, cls: OdCell['vehicleClass'], vph: number): void => {
    const next = setCellVolume(draft, f, to, cls, vph);
    const key = odKey({ originZoneId: f, destinationZoneId: to, vehicleClass: cls });
    change(next, model.edited.includes(key) ? model.edited : [...model.edited, key]);
  };
  const startStarter = (): void => {
    if (model.maxTrips === null) return;
    const cells = starterCells({
      places,
      cells: draft.odMatrix,
      edited: new Set(model.edited),
      maxTrips: model.maxTrips,
      hours: model.hours,
    });
    change({ ...draft, odMatrix: cells });
    setStarterNote(true);
  };
  return (
    <div>
      <p>{t('editor.setup.trips.lead')}</p>
      <p>{t('editor.setup.trips.syntheticNote')}</p>
      {model.available ? null : <p role="note">{t('editor.setup.stub.dataNotLoaded')}</p>}
      {places.length === 0 ? <p>{t('editor.setup.trips.noPlaces')}</p> : null}
      <div role="group" aria-label={t('editor.setup.trips.view')}>
        {(['simple', 'advanced'] as const).map((v) => (
          <button
            key={v}
            type="button"
            aria-pressed={view === v}
            onClick={() => {
              setView(v);
            }}
          >
            {t(v === 'simple' ? 'editor.setup.trips.simple' : 'editor.setup.trips.advanced')}
          </button>
        ))}
      </div>
      {draft.odMatrix.length === 0 && places.length > 0 && props.canEdit ? (
        <div>
          <button
            type="button"
            disabled={!editable || model.maxTrips === null}
            onClick={startStarter}
          >
            {t('editor.setup.trips.startStarter')}
          </button>{' '}
          <button type="button" disabled={!editable}>
            {t('editor.setup.trips.startEmpty')}
          </button>
          {model.maxTrips === null ? <p>{t('editor.setup.stub.action')}</p> : null}
        </div>
      ) : null}
      {starterNote ? <p role="note">{t('editor.setup.trips.starterLabel')}</p> : null}
      {view === 'simple' && fromId !== null ? (
        <div>
          <label>
            {t('editor.setup.trips.pickPlace')}{' '}
            <select
              value={fromId}
              onChange={(event) => {
                setFrom(event.target.value);
              }}
            >
              {places.map((p) => (
                <option key={p.zoneId} value={p.zoneId}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <h5>
            {t('editor.setup.trips.fromPlace', {
              place: places.find((p) => p.zoneId === fromId)?.name ?? '',
            })}
          </h5>
          <ul>
            {simpleRows(draft, fromId, places).map((row) => (
              <li key={row.destinationZoneId}>
                {row.kind === 'editedInAdvanced' ? (
                  <>
                    <span>{t('editor.setup.trips.editedRow', { place: row.name })}</span>{' '}
                    <button
                      type="button"
                      onClick={() => {
                        setView('advanced');
                      }}
                    >
                      {t('editor.setup.trips.openAdvanced')}
                    </button>
                  </>
                ) : (
                  <>
                    <Field
                      label={t('editor.setup.trips.rowLabel', {
                        vehicleType: t(VEHICLE_KEY.passenger),
                        from: places.find((p) => p.zoneId === fromId)?.name ?? '',
                        to: row.name,
                      })}
                      value={row.vehiclesPerHour}
                      max={max}
                      disabled={!editable}
                      onCommit={(v) => {
                        edit(fromId, row.destinationZoneId, 'passenger', v);
                      }}
                    />{' '}
                    <button
                      type="button"
                      aria-pressed={
                        select?.kind === 'desireLine' &&
                        select.id === `${fromId}>${row.destinationZoneId}`
                      }
                      onClick={() => {
                        actions.selectDesireLine?.(fromId, row.destinationZoneId);
                      }}
                    >
                      {t('editor.setup.trips.showLine', {
                        from: places.find((p) => p.zoneId === fromId)?.name ?? '',
                        to: row.name,
                      })}
                    </button>
                  </>
                )}
                {otherTypes
                  ? VEHICLE_CLASSES.filter((c) => c !== 'passenger').map((cls) => (
                      <div key={cls}>
                        <Field
                          label={t('editor.setup.trips.rowLabel', {
                            vehicleType: t(VEHICLE_KEY[cls]),
                            from: places.find((p) => p.zoneId === fromId)?.name ?? '',
                            to: row.name,
                          })}
                          value={
                            draft.odMatrix.find(
                              (c) =>
                                odKey(c) ===
                                odKey({
                                  originZoneId: fromId,
                                  destinationZoneId: row.destinationZoneId,
                                  vehicleClass: cls,
                                }),
                            )?.vehiclesPerHour ?? 0
                          }
                          max={max}
                          disabled={!editable}
                          onCommit={(v) => {
                            edit(fromId, row.destinationZoneId, cls, v);
                          }}
                        />
                      </div>
                    ))
                  : null}
              </li>
            ))}
          </ul>
          <label>
            <input
              type="checkbox"
              checked={otherTypes}
              onChange={(event) => {
                setOtherTypes(event.target.checked);
              }}
            />
            {t('editor.setup.trips.otherTypes')}
          </label>
          <p>{t('editor.setup.trips.busNote')}</p>
        </div>
      ) : null}
      {view === 'advanced' ? (
        <table>
          <caption>{t('editor.setup.trips.advancedCaption')}</caption>
          <thead>
            <tr>
              <th scope="col">{t('editor.setup.trips.colFrom')}</th>
              <th scope="col">{t('editor.setup.trips.colTo')}</th>
              <th scope="col">{t('editor.setup.term.vehicleType')}</th>
              <th scope="col">{t('editor.setup.term.vehiclesPerHour')}</th>
              <th scope="col">{t('editor.setup.trips.remove')}</th>
            </tr>
          </thead>
          <tbody>
            {draft.odMatrix.map((c) => {
              const name = (id: string): string => places.find((p) => p.zoneId === id)?.name ?? id;
              return (
                <tr key={odKey(c)}>
                  <td>{name(c.originZoneId)}</td>
                  <td>{name(c.destinationZoneId)}</td>
                  <td>{t(VEHICLE_KEY[c.vehicleClass])}</td>
                  <td>
                    <Field
                      label={t('editor.setup.trips.rowLabel', {
                        vehicleType: t(VEHICLE_KEY[c.vehicleClass]),
                        from: name(c.originZoneId),
                        to: name(c.destinationZoneId),
                      })}
                      value={c.vehiclesPerHour}
                      max={max}
                      disabled={!editable}
                      onCommit={(v) => {
                        edit(c.originZoneId, c.destinationZoneId, c.vehicleClass, v);
                      }}
                    />
                  </td>
                  <td>
                    <button
                      type="button"
                      disabled={!editable}
                      onClick={() => {
                        change(removeCell(draft, odKey(c)));
                      }}
                    >
                      {t('editor.setup.trips.remove')}
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      ) : null}
      {model.hours > 0 ? (
        <p>{t('editor.setup.trips.total', { trips: String(total), hours: String(model.hours) })}</p>
      ) : null}
      {model.hours > 0 && model.maxTrips !== null && nearCap(total, model.maxTrips) ? (
        <p role="note">
          {t('editor.setup.trips.totalWithCap', {
            trips: String(total),
            cap: String(model.maxTrips),
          })}
        </p>
      ) : null}
      <details>
        <summary style={SUMMARY_STYLE}>{t('editor.setup.trips.timeSection')}</summary>
        <p>{t('editor.setup.trips.timeDefault')}</p>
        <p>{t('editor.setup.term.seed')}</p>
        <TechnicalDetails>
          <p>{t('editor.setup.trips.shares')}</p>
        </TechnicalDetails>
      </details>
    </div>
  );
}
