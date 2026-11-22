// OD_Table_Editor (Requirements 22.2 to 22.8, 22.17, 22.18, 22.28, 22.29). A native table with
// column headers. For `demand.edit` each row has origin and destination selects by zone name, a
// vehicle class select without `bus` (buses come only from transit lines) and without `bicycle`
// (P1, off), and a vehicles-per-hour input named "{origin} to {destination}, {class}, vehicles per
// hour". Other roles get the same table as text, with the same totals and the read-only note.
import { BODY_TEXT, LEGEND, LIST, PANEL_SECTION, PANEL_SUBHEADING, TD, TH } from '../styles';
import { buttonClass, CONTROL_CLASS } from '../../../shared';
import { VEHICLE_CLASSES, type OdCell, type VehicleClass } from '@simtj/contracts';
import { useEffect, useId, useState, type ReactElement } from 'react';
import { useEditorT, type EditorMessageKey } from '../i18n/editor-messages';
import { useAvailability, useDispatch, useEditorState } from '../session/store';
import { classTotals } from './logic/class-totals';
import { parseClock, parseMinutes, withTiming } from './logic/clock-input';
import { toCreateDemandBuildRequest } from './logic/demand-draft';
import {
  DEFAULT_TIME_PROFILE,
  formatClock,
  sharesTotal,
  sliceLabels,
  timeProfileEquals,
} from './logic/time-profile';

/** The classes the table offers (22.4, 22.5): never `bus`, and `bicycle` only where enabled. */
export const OFFERED_CLASSES: readonly VehicleClass[] = VEHICLE_CLASSES.filter(
  (c) => c !== 'bicycle',
);

const classKey = (c: string): EditorMessageKey => `editor.vehicleClass.${c}` as EditorMessageKey;

function CommitInput(props: {
  readonly label: string;
  readonly value: string;
  readonly parse: (text: string) => number | null;
  readonly onCommit: (n: number) => void;
  readonly invalidText: string;
  readonly inputMode?: 'numeric' | 'decimal' | 'text';
}): ReactElement {
  const id = useId();
  const errId = useId();
  const [text, setText] = useState(props.value);
  const [invalid, setInvalid] = useState(false);
  useEffect(() => {
    setText(props.value);
    setInvalid(false);
  }, [props.value]);
  const commit = (): void => {
    const n = props.parse(text);
    if (n === null) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    props.onCommit(n);
  };
  return (
    <span>
      <label className="text-sm font-medium text-on-surface" htmlFor={id}>
        {props.label}
      </label>{' '}
      <input
        className={CONTROL_CLASS}
        id={id}
        type="text"
        inputMode={props.inputMode ?? 'numeric'}
        value={text}
        size={8}
        aria-invalid={invalid}
        aria-describedby={invalid ? errId : undefined}
        onChange={(e) => {
          setText(e.target.value);
        }}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            commit();
          }
        }}
      />
      {invalid ? <span id={errId}> {props.invalidText}</span> : null}
    </span>
  );
}

const parseVph = (text: string): number | null => {
  const t = text.trim();
  if (!/^\d+$/.test(t)) return null;
  const n = Number(t);
  return n <= 10_000 ? n : null;
};
const parseShare = (text: string): number | null => {
  const n = Number(text.trim());
  return text.trim() !== '' && Number.isFinite(n) && n >= 0 && n <= 1 ? n : null;
};
const parseSeed = (text: string): number | null => {
  const t = text.trim();
  if (!/^\d+$/.test(t)) return null;
  const n = Number(t);
  return n <= 2_147_483_647 ? n : null;
};

export function OdTableEditor(): ReactElement | null {
  const t = useEditorT();
  const state = useEditorState();
  const dispatch = useDispatch();
  const availability = useAvailability();
  const zoneSet = state.zones.networkMismatch ? null : state.zones.zoneSet;
  const draft = state.demand.draft;
  if (zoneSet === null || draft === null) return null;
  const canEdit = availability['od.cells'] && !state.projectGone;
  const busy = state.demand.build.kind === 'inFlight' || state.demand.build.kind === 'polling';
  const editable = canEdit && !busy;
  const zones = zoneSet.features.map((f) => f.properties);
  const zoneName = (id: string): string => zones.find((z) => z.zoneId === id)?.name ?? id;
  const profile = draft.timeProfile;
  const request = toCreateDemandBuildRequest(draft);
  const totals = classTotals(request.odMatrix, profile);
  const slices = sliceLabels(profile);
  const isDefault = timeProfileEquals(profile, DEFAULT_TIME_PROFILE);
  const issues = state.demand.issues;
  const patch = (rowKey: string, p: Partial<OdCell>): void => {
    dispatch({ type: 'demandCellEdited', rowKey, patch: p });
  };

  return (
    <section className={PANEL_SECTION} aria-labelledby="ed-od-h">
      <h4
        className={PANEL_SUBHEADING}
        id="ed-od-h"
        tabIndex={-1}
        data-setup-field="tripVolume tripErrors"
      >
        {t('editor.od.title')}
      </h4>
      {canEdit ? null : <p className={BODY_TEXT}>{t('editor.demand.readOnly')}</p>}
      <table aria-labelledby="ed-od-h">
        <thead>
          <tr>
            <th scope="col" className={TH}>
              {t('editor.od.column.origin')}
            </th>
            <th scope="col" className={TH}>
              {t('editor.od.column.destination')}
            </th>
            <th scope="col" className={TH}>
              {t('editor.od.column.vehicleClass')}
            </th>
            <th scope="col" className={TH}>
              {t('editor.od.column.vehiclesPerHour')}
            </th>
            {canEdit ? (
              <th scope="col" className={TH}>
                {t('editor.od.column.actions')}
              </th>
            ) : null}
          </tr>
        </thead>
        <tbody>
          {draft.rows.map((row, i) => {
            const c = row.cell;
            const rowNumber = String(i + 1);
            const vphName = t('editor.od.cellLabel', {
              origin: zoneName(c.originZoneId),
              destination: zoneName(c.destinationZoneId),
              className: t(classKey(c.vehicleClass)),
            });
            if (!canEdit) {
              return (
                <tr key={row.rowKey}>
                  <td className={TD}>{zoneName(c.originZoneId)}</td>
                  <td className={TD}>{zoneName(c.destinationZoneId)}</td>
                  <td className={TD}>{t(classKey(c.vehicleClass))}</td>
                  <td className={TD}>{String(c.vehiclesPerHour)}</td>
                </tr>
              );
            }
            return (
              <tr key={row.rowKey}>
                <td className={TD}>
                  <select
                    className={CONTROL_CLASS}
                    aria-label={t('editor.od.rowOrigin', { row: rowNumber })}
                    value={c.originZoneId}
                    disabled={!editable}
                    onChange={(e) => {
                      patch(row.rowKey, { originZoneId: e.target.value });
                    }}
                  >
                    {zones.map((z) => (
                      <option key={z.zoneId} value={z.zoneId}>
                        {z.name}
                      </option>
                    ))}
                  </select>
                </td>
                <td className={TD}>
                  <select
                    className={CONTROL_CLASS}
                    aria-label={t('editor.od.rowDestination', { row: rowNumber })}
                    value={c.destinationZoneId}
                    disabled={!editable}
                    onChange={(e) => {
                      patch(row.rowKey, { destinationZoneId: e.target.value });
                    }}
                  >
                    {zones.map((z) => (
                      <option key={z.zoneId} value={z.zoneId}>
                        {z.name}
                      </option>
                    ))}
                  </select>
                </td>
                <td className={TD}>
                  <select
                    className={CONTROL_CLASS}
                    aria-label={t('editor.od.rowClass', { row: rowNumber })}
                    value={c.vehicleClass}
                    disabled={!editable}
                    onChange={(e) => {
                      patch(row.rowKey, { vehicleClass: e.target.value as VehicleClass });
                    }}
                  >
                    {OFFERED_CLASSES.map((vc) => (
                      <option key={vc} value={vc}>
                        {t(classKey(vc))}
                      </option>
                    ))}
                  </select>
                </td>
                <td className={TD}>
                  <CommitInput
                    label={vphName}
                    value={String(c.vehiclesPerHour)}
                    parse={parseVph}
                    invalidText={t('editor.demand.error.vehiclesPerHour', { row: rowNumber })}
                    onCommit={(n) => {
                      if (n !== c.vehiclesPerHour) patch(row.rowKey, { vehiclesPerHour: n });
                    }}
                  />
                </td>
                <td className={TD}>
                  {availability['od.removeRow'] ? (
                    <button
                      type="button"
                      className={buttonClass()}
                      disabled={!editable}
                      aria-label={t('editor.od.removeRowN', { row: rowNumber })}
                      onClick={() => {
                        dispatch({ type: 'demandRowRemoved', rowKey: row.rowKey });
                      }}
                    >
                      {t('editor.od.removeRow')}
                    </button>
                  ) : null}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {canEdit && availability['od.addRow'] ? (
        <button
          type="button"
          className={buttonClass()}
          disabled={!editable}
          onClick={() => {
            dispatch({ type: 'demandRowAdded' });
          }}
        >
          {t('editor.od.addRow')}
        </button>
      ) : null}

      <fieldset disabled={!editable || !availability['od.timeProfile']}>
        <legend className={LEGEND}>{t('editor.od.timeProfile.legend')}</legend>
        {isDefault ? <p className={BODY_TEXT}>{t('editor.od.timeProfile.default')}</p> : null}
        {canEdit ? (
          <>
            <CommitInput
              label={t('editor.od.timeProfile.start')}
              value={formatClock(profile.timeWindow.startSeconds)}
              inputMode="text"
              parse={parseClock}
              invalidText={t('editor.od.timeProfile.invalidClock')}
              onCommit={(n) => {
                dispatch({
                  type: 'demandTimeProfile',
                  timeProfile: withTiming(profile, { startSeconds: n }),
                });
              }}
            />{' '}
            <CommitInput
              label={t('editor.od.timeProfile.end')}
              value={formatClock(profile.timeWindow.endSeconds)}
              inputMode="text"
              parse={parseClock}
              invalidText={t('editor.od.timeProfile.invalidClock')}
              onCommit={(n) => {
                dispatch({
                  type: 'demandTimeProfile',
                  timeProfile: withTiming(profile, { endSeconds: n }),
                });
              }}
            />{' '}
            <CommitInput
              label={t('editor.od.timeProfile.sliceMinutes')}
              value={String(profile.sliceSeconds / 60)}
              parse={parseMinutes}
              invalidText={t('editor.od.timeProfile.invalidMinutes')}
              onCommit={(n) => {
                dispatch({
                  type: 'demandTimeProfile',
                  timeProfile: withTiming(profile, { sliceSeconds: n * 60 }),
                });
              }}
            />
            <ol>
              {slices.map((slice, k) => (
                <li key={slice.n} className="py-0.5">
                  <CommitInput
                    label={t('editor.od.timeProfile.share', {
                      n: String(slice.n),
                      start: slice.start,
                      end: slice.end,
                    })}
                    value={String(profile.sliceShares[k] ?? 0)}
                    inputMode="decimal"
                    parse={parseShare}
                    invalidText={t('editor.demand.error.sliceShares')}
                    onCommit={(n) => {
                      const shares = [...profile.sliceShares];
                      shares[k] = n;
                      dispatch({
                        type: 'demandTimeProfile',
                        timeProfile: { ...profile, sliceShares: shares },
                      });
                    }}
                  />
                </li>
              ))}
            </ol>
          </>
        ) : (
          <ul className={LIST}>
            <li className="py-0.5">
              {t('editor.common.labelValue', {
                label: t('editor.od.timeProfile.start'),
                value: formatClock(profile.timeWindow.startSeconds),
              })}
            </li>
            <li className="py-0.5">
              {t('editor.common.labelValue', {
                label: t('editor.od.timeProfile.end'),
                value: formatClock(profile.timeWindow.endSeconds),
              })}
            </li>
            <li className="py-0.5">
              {t('editor.common.labelValue', {
                label: t('editor.od.timeProfile.sliceMinutes'),
                value: String(profile.sliceSeconds / 60),
              })}
            </li>
            {slices.map((slice, k) => (
              <li key={slice.n} className="py-0.5">
                {t('editor.common.labelValue', {
                  label: t('editor.od.timeProfile.share', {
                    n: String(slice.n),
                    start: slice.start,
                    end: slice.end,
                  }),
                  value: String(profile.sliceShares[k] ?? 0),
                })}
              </li>
            ))}
          </ul>
        )}
        <p className={BODY_TEXT}>
          {t('editor.od.timeProfile.sum', { sum: String(sharesTotal(profile)) })}
        </p>
      </fieldset>

      {canEdit && availability['od.seed'] ? (
        <CommitInput
          label={t('editor.od.seed')}
          value={String(draft.seed)}
          parse={parseSeed}
          invalidText={t('editor.od.seedInvalid')}
          onCommit={(n) => {
            if (n !== draft.seed) dispatch({ type: 'demandSeed', seed: n });
          }}
        />
      ) : (
        <p className={BODY_TEXT}>
          {t('editor.common.labelValue', { label: t('editor.od.seed'), value: String(draft.seed) })}
        </p>
      )}

      <ul className={LIST} aria-label={t('editor.od.totalsLabel')}>
        {totals.map((total) => (
          <li key={total.vehicleClass} className="py-0.5">
            {t('editor.od.classTotal', {
              className: t(classKey(total.vehicleClass)),
              vehiclesPerHour: String(total.vehiclesPerHour),
              trips: total.trips === null ? '—' : String(total.trips),
            })}
          </li>
        ))}
      </ul>

      {issues.length > 0 ? (
        <ul className={LIST} aria-label={t('editor.od.issuesLabel')}>
          {issues.map((issue, k) => (
            <li key={`${issue.path}:${issue.code}:${String(k)}`}>
              {t('editor.common.labelValue', {
                label: t('editor.validation.error'),
                value: t(issue.messageKey, issue.params),
              })}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
