// Step 4, Trips (scenario-setup-ux R6). Two views over the one session `DemandDraft`:
//  - Simple: one place at a time, a passenger vehicles-per-hour field per other place. Every commit
//    is main's `demandCellEdited` or `demandRowAdded`; a pair with other vehicle types reads
//    "Edited in Advanced" and is left alone.
//  - Advanced: the existing OD_Table_Editor (with the time profile and seed) and Desire_Line_Table.
// Starter values are example assumptions (labeled synthetic) and only fill pairs with no row.
import { MAX_VEHICLES_PER_HOUR_PER_CELL, MAX_TRIP_COUNT } from '@simtj/contracts';
import { useId, useState, type ReactElement } from 'react';
import { buttonClass, CONTROL_CLASS } from '../../../../shared';
import { DemandPanel } from '../../demand/DemandPanel';
import { SyntheticDemandBanner } from '../../demand/SyntheticDemandBanner';
import { formatClock } from '../../demand/logic/time-profile';
import { useEditorT } from '../../i18n/editor-messages';
import { EditorDialog, useDialogHost } from '../../shared-ui/EditorDialog';
import { useAvailability, useDispatch, useEditorState } from '../../session/store';
import {
  ALERT_BOX,
  BODY_TEXT,
  FIELD_ROW,
  INLINE_ROW,
  LIST,
  MUTED_TEXT,
  RADIO_LABEL,
} from '../../styles';
import { fieldTarget } from '../focus-field';
import { useSetupFocus } from '../focus/setup-focus';
import { placesOf } from '../model/places';
import { TechnicalDetails } from '../TechnicalDetails';
import { nearCap, simpleEdit, simpleRows, totalTrips } from '../trips/simple-view';
import { exampleRowKeys, starterAdditions, windowHours } from '../trips/starter-state';
import { validateVolume, type VolumeError } from '../trips/validate-volume';
const ERROR_KEY = {
  notInteger: 'editor.setup.trips.error.notInteger',
  negative: 'editor.setup.trips.error.negative',
  tooLarge: 'editor.setup.trips.error.tooLarge',
} as const satisfies Record<VolumeError, string>;
function VolumeField(props: {
  readonly label: string;
  readonly value: number;
  readonly first: boolean;
  readonly disabled: boolean;
  readonly onCommit: (vehiclesPerHour: number) => void;
}): ReactElement {
  const t = useEditorT();
  const errId = useId();
  const [error, setError] = useState<VolumeError | null>(null);
  return (
    <span className="flex flex-col gap-1">
      <input
        // A new stored value remounts the field, so it never shows text the draft no longer has.
        key={props.value}
        type="text"
        inputMode="numeric"
        className={CONTROL_CLASS}
        aria-label={props.label}
        aria-invalid={error !== null}
        aria-describedby={error === null ? undefined : errId}
        data-setup-field={props.first ? 'tripVolume' : undefined}
        defaultValue={String(props.value)}
        disabled={props.disabled}
        onBlur={(e) => {
          const result = validateVolume(e.target.value, MAX_VEHICLES_PER_HOUR_PER_CELL);
          if (!result.ok) {
            setError(result.error);
            return;
          }
          setError(null);
          props.onCommit(result.value);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
        }}
      />
      {error === null ? null : (
        <span id={errId} role="alert" className={MUTED_TEXT}>
          {t(ERROR_KEY[error], { max: String(MAX_VEHICLES_PER_HOUR_PER_CELL) })}
        </span>
      )}
    </span>
  );
}
const INLINE_DESTINATIONS = 3;
function SimpleView(): ReactElement {
  const t = useEditorT();
  const state = useEditorState();
  const dispatch = useDispatch();
  const availability = useAvailability();
  const { setTripsView, reveal } = useSetupFocus();
  const host = useDialogHost<{ readonly rowKey: string | null }>(
    'trips-simple',
    t('editor.setup.trips.simpleBack'),
    (rowKey) => ({ rowKey }),
  );
  const places = placesOf(state);
  const draft = state.demand.draft;
  const [from, setFrom] = useState<string | null>(null);
  const fromId = places.find((p) => p.zoneId === from)?.zoneId ?? places[0]?.zoneId ?? null;
  const rows = draft?.rows ?? [];
  const canEdit = availability['od.cells'] && !state.projectGone;
  const canAdd = availability['od.addRow'] && canEdit;
  const busy = state.demand.build.kind === 'inFlight' || state.demand.build.kind === 'polling';
  const editable = canEdit && !busy;
  const profile = draft?.timeProfile;
  const hours = profile === undefined ? 1 : windowHours(profile);
  const total = totalTrips(rows, hours);
  const examples =
    profile === undefined ? new Set<string>() : exampleRowKeys(places, rows, profile);
  const additions = profile === undefined ? [] : starterAdditions(places, rows, profile);
  const fromName = places.find((p) => p.zoneId === fromId)?.name ?? '';
  const list = fromId === null ? [] : simpleRows(rows, fromId, places);
  const issues = state.demand.issues;
  const idPrefix = useId();
  const listEl = (
    <ul className={LIST} aria-label={t('editor.setup.trips.listLabel', { zoneName: fromName })}>
      {list.map((row, i) => (
        <li key={row.destinationZoneId} className={INLINE_ROW}>
          <span className="min-w-24 text-sm text-on-surface">
            {t('editor.setup.trips.to', { zoneName: row.name })}
          </span>
          {row.kind === 'editedInAdvanced' ? (
            <>
              <span className={BODY_TEXT}>{t('editor.setup.trips.editedInAdvanced')}</span>
              <button
                type="button"
                className={buttonClass()}
                onClick={() => {
                  reveal({
                    step: 'trips',
                    tripsView: 'advanced',
                    focus: fieldTarget('tripVolume'),
                  });
                }}
              >
                {t('editor.setup.trips.openAdvanced')}
              </button>
            </>
          ) : editable ? (
            <VolumeField
              label={t('editor.setup.trips.volumeLabel', {
                from: fromName,
                to: row.name,
              })}
              value={row.vehiclesPerHour}
              first={i === 0}
              disabled={false}
              onCommit={(vehiclesPerHour) => {
                if (fromId === null) return;
                const edit = simpleEdit(rows, fromId, row.destinationZoneId, vehiclesPerHour);
                if (edit.kind === 'edit') {
                  dispatch({
                    type: 'demandCellEdited',
                    rowKey: edit.rowKey,
                    patch: { vehiclesPerHour: edit.vehiclesPerHour },
                  });
                } else if (edit.kind === 'add' && canAdd) {
                  dispatch({ type: 'demandRowAdded', cell: edit.cell });
                }
              }}
            />
          ) : (
            <span className={BODY_TEXT}>{String(row.vehiclesPerHour)}</span>
          )}
          <span className={MUTED_TEXT}>{t('editor.setup.trips.unit')}</span>
        </li>
      ))}
    </ul>
  );
  return (
    <>
      {places.length < 2 ? <p className={BODY_TEXT}>{t('editor.setup.trips.noPlaces')}</p> : null}
      {canEdit ? null : <p className={BODY_TEXT}>{t('editor.demand.readOnly')}</p>}
      {canAdd ? (
        <div className={INLINE_ROW}>
          <button
            type="button"
            className={buttonClass()}
            disabled={!editable || additions.length === 0}
            onClick={() => {
              dispatch({ type: 'demandStarterApplied', cells: additions });
            }}
          >
            {t('editor.setup.trips.starter.typical')}
          </button>
          <button
            type="button"
            className={buttonClass()}
            disabled={!editable || examples.size === 0}
            onClick={() => {
              // Only rows that still equal an example value: anything the user typed stays.
              for (const rowKey of examples) dispatch({ type: 'demandRowRemoved', rowKey });
            }}
          >
            {t('editor.setup.trips.starter.empty')}
          </button>
        </div>
      ) : null}
      {examples.size > 0 ? (
        <p role="note" className={BODY_TEXT}>
          {t('editor.setup.trips.starter.label')}
        </p>
      ) : null}
      {fromId === null ? null : (
        <div className={FIELD_ROW}>
          <label className="text-sm font-medium text-on-surface" htmlFor={`${idPrefix}-from`}>
            {t('editor.setup.trips.from')}
          </label>
          <select
            id={`${idPrefix}-from`}
            className={CONTROL_CLASS}
            value={fromId}
            onChange={(e) => {
              setFrom(e.target.value);
            }}
          >
            {places.map((p) => (
              <option key={p.zoneId} value={p.zoneId}>
                {p.name}
              </option>
            ))}
          </select>
        </div>
      )}
      {list.length <= INLINE_DESTINATIONS ? (
        listEl
      ) : (
        <div className="flex flex-col gap-2">
          <p
            className={BODY_TEXT}
            tabIndex={-1}
            data-testid="simple-summary"
            data-setup-field="tripVolume"
          >
            {t('editor.setup.trips.simpleSummary', {
              zoneName: fromName,
              count: String(list.length),
            })}
          </p>
          <div>
            <button
              ref={host.openerRef}
              type="button"
              className={buttonClass(editable ? 'primary' : 'secondary')}
              onClick={() => {
                host.tryOpen({ rowKey: null });
              }}
            >
              {t(editable ? 'editor.setup.trips.simpleEdit' : 'editor.setup.trips.simpleView', {
                zoneName: fromName,
              })}
            </button>
          </div>
          {host.open === null ? null : (
            <EditorDialog
              name="trips-simple"
              title={t('editor.setup.trips.simpleDialogTitle', { zoneName: fromName })}
              note={<SyntheticDemandBanner sticky={false} />}
              onClose={host.close}
              pickFocus={(body) =>
                body.querySelector<HTMLElement>('input:not([disabled]), button:not([disabled])')
              }
            >
              {listEl}
            </EditorDialog>
          )}
        </div>
      )}
      {issues.length === 0 ? null : (
        <div role="alert" className={ALERT_BOX} tabIndex={-1} data-setup-field="tripErrors">
          <ul className={LIST}>
            {issues.map((issue, i) => (
              <li key={`${issue.code}-${String(i)}`}>{t(issue.messageKey, issue.params)}</li>
            ))}
          </ul>
        </div>
      )}
      <p className={BODY_TEXT}>
        {nearCap(total, MAX_TRIP_COUNT)
          ? t('editor.setup.trips.nearCap', { trips: String(total), cap: String(MAX_TRIP_COUNT) })
          : t('editor.setup.trips.total', { trips: String(total) })}
      </p>
      <p className={MUTED_TEXT}>{t('editor.setup.trips.busNote')}</p>
      <div className={INLINE_ROW}>
        <button
          type="button"
          className={buttonClass()}
          onClick={() => {
            reveal({ step: 'trips', tripsView: 'advanced', focus: fieldTarget('tripVolume') });
          }}
        >
          {t('editor.setup.trips.addOther')}
        </button>
      </div>
      {profile === undefined ? null : (
        <details className="min-w-0">
          <summary className="cursor-pointer text-sm font-medium text-on-surface">
            {t('editor.setup.trips.time.summary')}
          </summary>
          <div className="mt-2 flex flex-col gap-2">
            <p className={BODY_TEXT}>
              {t('editor.setup.trips.time.window', {
                window: `${formatClock(profile.timeWindow.startSeconds)}–${formatClock(profile.timeWindow.endSeconds)}`,
              })}
            </p>
            <p className={BODY_TEXT}>
              {t('editor.setup.trips.time.seed', { seed: String(draft?.seed ?? 0) })}
            </p>
            <button
              type="button"
              className={buttonClass()}
              onClick={() => {
                setTripsView('advanced');
              }}
            >
              {t('editor.setup.trips.time.edit')}
            </button>
          </div>
        </details>
      )}
    </>
  );
}
export function TripsStep(): ReactElement {
  const t = useEditorT();
  const state = useEditorState();
  const { tripsView, setTripsView } = useSetupFocus();
  const id = useId();
  const draft = state.demand.draft;
  return (
    <>
      <p className={BODY_TEXT}>{t('editor.setup.trips.lead')}</p>
      <SyntheticDemandBanner sticky={false} />
      <fieldset className="m-0 flex flex-wrap items-center gap-3 border-0 p-0">
        <legend className="sr-only">{t('editor.setup.trips.view.label')}</legend>
        {(['simple', 'advanced'] as const).map((view) => (
          <label key={view} className={RADIO_LABEL}>
            <input
              type="radio"
              name={`${id}-view`}
              checked={tripsView === view}
              onChange={() => {
                setTripsView(view);
              }}
            />
            {t(
              view === 'simple'
                ? 'editor.setup.trips.view.simple'
                : 'editor.setup.trips.view.advanced',
            )}
          </label>
        ))}
      </fieldset>
      {tripsView === 'simple' ? (
        <SimpleView />
      ) : (
        <DemandPanel parts={['loadError', 'od', 'desire']} />
      )}
      <TechnicalDetails>
        <span>{t('editor.setup.technical.od', { cells: String(draft?.rows.length ?? 0) })}</span>
      </TechnicalDetails>
    </>
  );
}
