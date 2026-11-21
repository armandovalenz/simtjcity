// Step 4, Trips (scenario-setup-ux R6). A Simple and an Advanced view over ONE `DemandDraft`: the
// views never keep a copy, so switching them cannot lose data. Starter values fill unedited cells
// with labeled example assumptions. The time of day section and the full OD table of 2d-editor
// Requirement 22 are only partly built (see the notes in the report): the Advanced view is a basic
// table of the cells, and the time of day is shown read-only.
import { VEHICLE_CLASSES, type OdCell } from '@simtj/contracts';
import { useId, useState, type ReactElement } from 'react';
import { useT, type MessageKey } from '../../../../shared';
import { clock, equalShares, sharesTotal, sliceLabels } from '../../demand/logic/time-profile';
import { useEditorState } from '../../session/store';
import type { DemandIssueVM, SetupActions, SetupModel } from '../model/setup-model';
import { odKey, type DemandDraft, type TimeProfile } from '../model/types';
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
/**
 * Cap used for starter values when the browser does not know `maxDemandTrips` (it is a server limit,
 * not a contract constant). Starter totals stay under half of it. The server still enforces its own
 * cap and reports `DEMAND_TRIP_CAP_EXCEEDED` in the Build step.
 */
export const STARTER_TRIP_BUDGET = 20_000;

function toSeconds(hhmm: string): number | null {
  const m = /^(\d{2}):(\d{2})$/.exec(hhmm);
  if (m === null) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  return h > 23 || min > 59 ? null : (h * 60 + min) * 60;
}

const round4 = (n: number): number => Math.round(n * 10_000) / 10_000;

/** A new profile for a changed window or step. Shares restart equal when the slice count changes. */
export function withWindow(
  tp: TimeProfile,
  start: number,
  end: number,
  sliceSeconds: number,
): TimeProfile {
  const window = end - start;
  const count =
    window > 0 && sliceSeconds > 0 && window % sliceSeconds === 0 ? window / sliceSeconds : null;
  const sliceShares =
    count === null || count === tp.sliceShares.length ? [...tp.sliceShares] : equalShares(count);
  return { timeWindow: { startSeconds: start, endSeconds: end }, sliceSeconds, sliceShares };
}

function issueText(
  issue: DemandIssueVM,
  draft: DemandDraft,
  nameOf: (zoneId: string) => string,
  t: ReturnType<typeof useT>,
): { text: string; goTo: 'entrances' | null } {
  if (issue.path.startsWith('/timeProfile')) {
    if (issue.path === '/timeProfile/timeWindow') {
      return { text: t('editor.setup.demandError.time.window'), goTo: null };
    }
    if (issue.path === '/timeProfile/sliceShares') {
      return { text: t('editor.setup.demandError.time.shares'), goTo: null };
    }
    return { text: t('editor.setup.demandError.time.step'), goTo: null };
  }
  const m = /^\/odMatrix\/(\d+)/.exec(issue.path);
  const cell = m === null ? undefined : draft.odMatrix[Number(m[1])];
  if (cell === undefined) return { text: t('editor.setup.demandError.generic'), goTo: null };
  const params = { from: nameOf(cell.originZoneId), to: nameOf(cell.destinationZoneId) };
  switch (issue.code) {
    case 'OD_BUS_NOT_ALLOWED':
      return { text: t('editor.setup.demandError.row.OD_BUS_NOT_ALLOWED', params), goTo: null };
    case 'OD_SURROUNDING_SELF_PAIR':
      return {
        text: t('editor.setup.demandError.row.OD_SURROUNDING_SELF_PAIR', params),
        goTo: null,
      };
    case 'ZONE_HAS_NO_SOURCE':
      return {
        text: t('editor.setup.demandError.row.ZONE_HAS_NO_SOURCE', params),
        goTo: 'entrances',
      };
    case 'ZONE_HAS_NO_SINK':
      return {
        text: t('editor.setup.demandError.row.ZONE_HAS_NO_SINK', params),
        goTo: 'entrances',
      };
    default:
      return { text: t('editor.setup.demandError.row.generic', params), goTo: null };
  }
}

function TimeSection(props: {
  readonly model: SetupModel;
  readonly actions: SetupActions;
  readonly editable: boolean;
}): ReactElement {
  const t = useT();
  const { model, actions, editable } = props;
  const tp = model.timeProfile;
  if (tp === null) {
    return (
      <>
        <p>{t('editor.setup.trips.timeDefault')}</p>
        <p>{t('editor.setup.term.seed')}</p>
      </>
    );
  }
  const can = editable && actions.changeTimeProfile !== undefined;
  const change = (next: TimeProfile): void => {
    actions.changeTimeProfile?.(next);
  };
  const labels = sliceLabels(tp);
  const total = Math.round(sharesTotal(tp) * 10_000) / 100;
  return (
    <div>
      <p>
        {t('editor.setup.trips.timeValue', {
          start: clock(tp.timeWindow.startSeconds),
          end: clock(tp.timeWindow.endSeconds),
          step: String(tp.sliceSeconds / 60),
        })}
      </p>
      <p>{t('editor.setup.trips.timeNote')}</p>
      <div>
        <label>
          {t('editor.setup.trips.startTime')}{' '}
          <input
            type="time"
            step={60}
            value={clock(tp.timeWindow.startSeconds)}
            disabled={!can}
            onChange={(event) => {
              const v = toSeconds(event.target.value);
              if (v !== null) {
                change(withWindow(tp, v, tp.timeWindow.endSeconds, tp.sliceSeconds));
              }
            }}
          />
        </label>{' '}
        <label>
          {t('editor.setup.trips.endTime')}{' '}
          <input
            type="time"
            step={60}
            value={clock(tp.timeWindow.endSeconds)}
            disabled={!can}
            onChange={(event) => {
              const v = toSeconds(event.target.value);
              if (v !== null) {
                change(withWindow(tp, tp.timeWindow.startSeconds, v, tp.sliceSeconds));
              }
            }}
          />
        </label>{' '}
        <label>
          {t('editor.setup.trips.stepMinutes')}{' '}
          <input
            type="number"
            min={1}
            value={tp.sliceSeconds / 60}
            disabled={!can}
            onChange={(event) => {
              const m = Number(event.target.value);
              if (Number.isInteger(m) && m >= 1) {
                change(
                  withWindow(tp, tp.timeWindow.startSeconds, tp.timeWindow.endSeconds, m * 60),
                );
              }
            }}
          />
        </label>
      </div>
      <ul>
        {labels.map((l, i) => (
          <li key={l.n}>
            <label>
              {t('editor.setup.trips.shareLabel', { start: l.start, end: l.end })}{' '}
              <input
                type="number"
                min={0}
                max={100}
                step="any"
                value={Math.round((tp.sliceShares[i] ?? 0) * 10_000) / 100}
                disabled={!can}
                onChange={(event) => {
                  const pct = Number(event.target.value);
                  if (!Number.isFinite(pct) || pct < 0 || pct > 100) return;
                  const shares = tp.sliceShares.map((v, k) => (k === i ? round4(pct / 100) : v));
                  change({ ...tp, sliceShares: shares });
                }}
              />
            </label>
          </li>
        ))}
      </ul>
      <p>{t('editor.setup.trips.sharesTotal', { total: String(total) })}</p>
      <label>
        {t('editor.setup.term.seed')}{' '}
        <input
          type="number"
          min={0}
          step={1}
          value={model.draft.seed}
          disabled={!editable || actions.changeSeed === undefined}
          onChange={(event) => {
            const n = Number(event.target.value);
            if (Number.isInteger(n) && n >= 0) actions.changeSeed?.(n);
          }}
        />
      </label>
    </div>
  );
}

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
  /** A `data-setup-field` target, for the To do item that names this field. */
  readonly setupField?: string;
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
        data-setup-field={props.setupField}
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
  const [startedEmpty, setStartedEmpty] = useState(false);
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
    const cells = starterCells({
      places,
      cells: draft.odMatrix,
      edited: new Set(model.edited),
      maxTrips: model.maxTrips ?? STARTER_TRIP_BUDGET,
      hours: model.hours,
    });
    change({ ...draft, odMatrix: cells });
  };
  // Derived from the session, not kept here, so the label survives a step switch (R6.5): a cell the
  // user never typed is a starter value.
  const editedKeys = new Set(model.edited);
  const hasStarterValues = draft.odMatrix.some((c) => !editedKeys.has(odKey(c)));
  const firstVolume = 'tripVolume';
  return (
    <div>
      <p>{t('editor.setup.trips.lead')}</p>
      <p>{t('editor.setup.trips.syntheticNote')}</p>
      {model.available ? null : <p role="note">{t('editor.setup.stub.dataNotLoaded')}</p>}
      {places.length === 0 ? <p>{t('editor.setup.trips.noPlaces')}</p> : null}
      {model.issues.length === 0 ? null : (
        <ul
          aria-label={t('editor.setup.trips.issuesLabel')}
          tabIndex={-1}
          data-setup-field="tripErrors"
        >
          {model.issues.map((issue, i) => {
            const text = issueText(
              issue,
              draft,
              (id) => places.find((p) => p.zoneId === id)?.name ?? id,
              t,
            );
            return (
              <li key={`${issue.path}-${String(i)}`} role="alert">
                {text.text}{' '}
                {text.goTo === null ? null : (
                  <button
                    type="button"
                    onClick={() => {
                      actions.goToStep?.('entrances');
                    }}
                    disabled={actions.goToStep === undefined}
                  >
                    {t('editor.setup.todo.goTo', { step: t('editor.setup.step.entrances.title') })}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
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
      {draft.odMatrix.length === 0 && places.length > 0 && props.canEdit && !startedEmpty ? (
        <div>
          <button
            type="button"
            disabled={!editable}
            data-setup-field="tripVolume"
            onClick={startStarter}
          >
            {t('editor.setup.trips.startStarter')}
          </button>{' '}
          <button
            type="button"
            disabled={!editable}
            onClick={() => {
              setStartedEmpty(true);
            }}
          >
            {t('editor.setup.trips.startEmpty')}
          </button>
        </div>
      ) : null}
      {hasStarterValues ? <p role="note">{t('editor.setup.trips.starterLabel')}</p> : null}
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
            {simpleRows(draft, fromId, places).map((row, rowIndex) => (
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
                      {...(rowIndex === 0 ? { setupField: firstVolume } : {})}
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
            {draft.odMatrix.map((c, cellIndex) => {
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
                      {...(cellIndex === 0 ? { setupField: firstVolume } : {})}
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
        <TimeSection model={model} actions={actions} editable={editable} />
        <TechnicalDetails>
          <p>{t('editor.setup.trips.shares')}</p>
        </TechnicalDetails>
      </details>
    </div>
  );
}
