// Trips dialog: the full "Trips between places" editor in a large native modal <dialog>, opened with
// showModal() like Create_Scenario_Dialog (focus moves in, Tab wraps, Escape and "Done" close, focus
// returns to the opener). It edits the one session draft live through the existing events
// (`demandRowAdded`, `demandRowRemoved`, `demandCellEdited`, `demandTimeProfile`, `demandSeed`), so
// there is no second copy of the draft and no Cancel to revert. It is the OD_Table_Editor of
// Requirements 22.2 to 22.8, 22.17, 22.18, 22.28 and 22.29 laid out for the width: one row per
// cell, full-width selects, column headers once. Roles without `od.cells` and a build in flight get
// the same dialog read-only.
import { BODY_TEXT, LEGEND, LIST } from '../styles';
import { buttonClass, CONTROL_CLASS } from '../../../shared';
import { VEHICLE_CLASSES, type OdCell, type VehicleClass } from '@simtj/contracts';
import { Fragment, useEffect, useId, useRef, useState, type ReactElement } from 'react';
import { useEditorT, type EditorMessageKey } from '../i18n/editor-messages';
import { useAvailability, useDispatch, useEditorState } from '../session/store';
import { wrapTab } from '../shared-ui/dialog-focus';
import { classTotals } from './logic/class-totals';
import { parseClock, parseMinutes, withTiming } from './logic/clock-input';
import { toCreateDemandBuildRequest } from './logic/demand-draft';
import type { DialogFocus } from './logic/od-open-target';
import type { DemandIssue } from './logic/validate-demand-draft';
import {
  DEFAULT_TIME_PROFILE,
  formatClock,
  sharesTotal,
  sliceLabels,
  timeProfileEquals,
} from './logic/time-profile';
import { SyntheticDemandBanner } from './SyntheticDemandBanner';

/** The classes the table offers (22.4, 22.5): never `bus`, and `bicycle` only where enabled. */
export const OFFERED_CLASSES: readonly VehicleClass[] = VEHICLE_CLASSES.filter(
  (c) => c !== 'bicycle',
);

const classKey = (c: string): EditorMessageKey => `editor.vehicleClass.${c}` as EditorMessageKey;

const ROW_PATH = /^\/odMatrix\/(\d+)(?:\/|$)/;
const rowOf = (issue: DemandIssue): number | null => {
  const m = ROW_PATH.exec(issue.path);
  return m === null ? null : Number(m[1]);
};

const TH_CLASS = 'border-b border-line-strong px-2 py-2 text-left text-xs font-semibold text-muted';
const TD_CLASS = 'border-b border-line px-2 py-2 align-top';

function CommitInput(props: {
  readonly label: string;
  readonly value: string;
  readonly parse: (text: string) => number | null;
  readonly onCommit: (n: number) => void;
  readonly invalidText: string;
  readonly inputMode?: 'numeric' | 'decimal' | 'text';
  /** Keep the label for assistive technology only (a table column header names it visually). */
  readonly hideLabel?: boolean;
  readonly wrapperClass?: string;
  readonly path?: string | undefined;
  readonly describedBy?: string | undefined;
  readonly invalidExternal?: boolean;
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
  const describedBy = [invalid ? errId : undefined, props.describedBy].filter(Boolean).join(' ');
  return (
    <span className={`flex flex-col gap-1 ${props.wrapperClass ?? ''}`}>
      <label
        className={props.hideLabel === true ? 'sr-only' : 'text-sm font-medium text-on-surface'}
        htmlFor={id}
      >
        {props.label}
      </label>
      <input
        className={CONTROL_CLASS}
        id={id}
        type="text"
        inputMode={props.inputMode ?? 'numeric'}
        value={text}
        data-od-path={props.path}
        aria-invalid={invalid || props.invalidExternal === true}
        aria-describedby={describedBy === '' ? undefined : describedBy}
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
      {invalid ? (
        <span id={errId} className="text-xs text-danger-text">
          {props.invalidText}
        </span>
      ) : null}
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

function TrashIcon(): ReactElement {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <path
        d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.5 8h6l.5-8M7 7v3.5M9 7v3.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** The element an issue points at: its own path, else the nearest shorter path, else the first field. */
export function issueTarget(root: HTMLElement, path: string): HTMLElement | null {
  let p = path;
  while (p !== '') {
    const el = root.querySelector<HTMLElement>(`[data-od-path="${p}"]`);
    if (el !== null && !(el instanceof HTMLInputElement && el.disabled)) return el;
    p = p.slice(0, Math.max(0, p.lastIndexOf('/')));
  }
  return null;
}

export function OdTripsDialog(props: {
  /** `issue` puts focus on the first problem's field; `first` on the first editable field. */
  readonly initialFocus: DialogFocus;
  readonly onClose: () => void;
}): ReactElement | null {
  const t = useEditorT();
  const state = useEditorState();
  const dispatch = useDispatch();
  const availability = useAvailability();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const titleId = useId();
  const issuesId = useId();
  const { onClose } = props;

  const zoneSet = state.zones.networkMismatch ? null : state.zones.zoneSet;
  const draft = state.demand.draft;
  const canEdit = availability['od.cells'] && !state.projectGone;
  const busy = state.demand.build.kind === 'inFlight' || state.demand.build.kind === 'polling';
  const editable = canEdit && !busy;
  const issues = state.demand.issues;
  const present = zoneSet !== null && draft !== null;

  // Open as a modal once, and focus the first useful field.
  const initialFocus = props.initialFocus;
  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog === null) return undefined;
    if (!dialog.open) dialog.showModal();
    const body = bodyRef.current;
    let target: HTMLElement | null = null;
    if (body !== null && editable) {
      const first = issues.at(0);
      if (initialFocus === 'issue' && first !== undefined) target = issueTarget(body, first.path);
      target ??=
        body.querySelector<HTMLElement>('select:not([disabled]), input:not([disabled])') ??
        body.querySelector<HTMLElement>('button:not([disabled])');
    }
    (target ?? titleRef.current)?.focus();
    return () => {
      if (dialog.open) dialog.close();
    };
    // Only on mount: later edits must not pull focus back.
  }, []);

  if (!present) return null;
  const zones = zoneSet.features.map((f) => f.properties);
  const zoneName = (id: string): string => zones.find((z) => z.zoneId === id)?.name ?? id;
  const profile = draft.timeProfile;
  const totals = classTotals(toCreateDemandBuildRequest(draft).odMatrix, profile);
  const slices = sliceLabels(profile);
  const isDefault = timeProfileEquals(profile, DEFAULT_TIME_PROFILE);
  const patch = (rowKey: string, p: Partial<OdCell>): void => {
    dispatch({ type: 'demandCellEdited', rowKey, patch: p });
  };
  const message = (issue: DemandIssue): string => t(issue.messageKey, issue.params);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      // Tailwind preflight zeroes margin and padding, which removes the browser's own centering of a
      // modal <dialog>; the classes restore it and style the ::backdrop. `open:flex` keeps a closed
      // dialog hidden.
      className="m-auto max-h-[90vh] w-[min(1100px,95vw)] flex-col overflow-hidden rounded-lg border border-line-strong bg-raised p-0 text-on-surface shadow-overlay open:flex backdrop:bg-black/40"
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          onClose();
          return;
        }
        if (dialogRef.current !== null) wrapTab(event, dialogRef.current);
      }}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <header className="flex shrink-0 flex-col gap-2 border-b border-line px-5 py-3">
        <h2
          id={titleId}
          ref={titleRef}
          tabIndex={-1}
          className="m-0 font-headline text-lg font-semibold"
        >
          {t('editor.od.title')}
        </h2>
        <SyntheticDemandBanner sticky={false} />
      </header>

      <div ref={bodyRef} className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 py-4">
        {issues.length > 0 ? (
          <div
            id={issuesId}
            role="alert"
            className="rounded-md border border-danger-text bg-sunken p-3 text-sm text-on-surface"
          >
            <p className="m-0 mb-1 font-semibold">
              {t('editor.od.dialog.issuesHeading', { count: String(issues.length) })}
            </p>
            <ul className={LIST} aria-label={t('editor.od.issuesLabel')}>
              {issues.map((issue, k) => (
                <li key={`${issue.path}:${issue.code}:${String(k)}`}>
                  {t('editor.common.labelValue', {
                    label: t('editor.validation.error'),
                    value: message(issue),
                  })}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {canEdit ? null : <p className={BODY_TEXT}>{t('editor.demand.readOnly')}</p>}
        {canEdit && busy ? <p className={BODY_TEXT}>{t('editor.od.dialog.locked')}</p> : null}

        <div className="overflow-x-auto">
          <table className="w-full min-w-[40rem] table-fixed border-collapse text-sm">
            <caption className="sr-only">{t('editor.od.title')}</caption>
            <thead>
              <tr>
                <th scope="col" className={`${TH_CLASS} w-[30%]`}>
                  {t('editor.od.column.origin')}
                </th>
                <th scope="col" className={`${TH_CLASS} w-[30%]`}>
                  {t('editor.od.column.destination')}
                </th>
                <th scope="col" className={`${TH_CLASS} w-[16%]`}>
                  {t('editor.od.column.vehicleClass')}
                </th>
                <th scope="col" className={`${TH_CLASS} w-[12%]`}>
                  {t('editor.od.column.vehiclesPerHour')}
                </th>
                {canEdit ? (
                  <th scope="col" className={`${TH_CLASS} w-[12%]`}>
                    {t('editor.od.column.actions')}
                  </th>
                ) : null}
              </tr>
            </thead>
            <tbody>
              {draft.rows.length === 0 ? (
                <tr>
                  <td className={TD_CLASS} colSpan={canEdit ? 5 : 4}>
                    {t('editor.od.dialog.noRows')}
                  </td>
                </tr>
              ) : null}
              {draft.rows.map((row, i) => {
                const c = row.cell;
                const rowNumber = String(i + 1);
                const rowIssues = issues.filter((issue) => rowOf(issue) === i);
                const issueId = `${issuesId}-row-${rowNumber}`;
                const describedBy = rowIssues.length > 0 ? issueId : undefined;
                const bad = rowIssues.length > 0;
                const vphName = t('editor.od.cellLabel', {
                  origin: zoneName(c.originZoneId),
                  destination: zoneName(c.destinationZoneId),
                  className: t(classKey(c.vehicleClass)),
                });
                const rowIssue = bad ? (
                  <tr>
                    <td
                      id={issueId}
                      className="border-b border-line px-2 pb-2 text-xs text-danger-text"
                      colSpan={canEdit ? 5 : 4}
                    >
                      {rowIssues.map((issue, k) => (
                        <span key={`${issue.code}:${String(k)}`} className="mr-3">
                          <span aria-hidden="true">{t('editor.common.warningMark')}</span>{' '}
                          {t('editor.common.labelValue', {
                            label: t('editor.validation.error'),
                            value: message(issue),
                          })}
                        </span>
                      ))}
                    </td>
                  </tr>
                ) : null;
                if (!canEdit) {
                  return (
                    <Fragment key={row.rowKey}>
                      <tr>
                        <td className={TD_CLASS}>{zoneName(c.originZoneId)}</td>
                        <td className={TD_CLASS}>{zoneName(c.destinationZoneId)}</td>
                        <td className={TD_CLASS}>{t(classKey(c.vehicleClass))}</td>
                        <td className={TD_CLASS}>{String(c.vehiclesPerHour)}</td>
                      </tr>
                      {rowIssue}
                    </Fragment>
                  );
                }
                return (
                  <Fragment key={row.rowKey}>
                    <tr>
                      <td className={TD_CLASS}>
                        <select
                          className={CONTROL_CLASS}
                          aria-label={t('editor.od.rowOrigin', { row: rowNumber })}
                          aria-invalid={bad}
                          aria-describedby={describedBy}
                          data-od-path={`/odMatrix/${String(i)}/originZoneId`}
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
                      <td className={TD_CLASS}>
                        <select
                          className={CONTROL_CLASS}
                          aria-label={t('editor.od.rowDestination', { row: rowNumber })}
                          aria-invalid={bad}
                          aria-describedby={describedBy}
                          data-od-path={`/odMatrix/${String(i)}/destinationZoneId`}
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
                      <td className={TD_CLASS}>
                        <select
                          className={CONTROL_CLASS}
                          aria-label={t('editor.od.rowClass', { row: rowNumber })}
                          aria-invalid={bad}
                          aria-describedby={describedBy}
                          data-od-path={`/odMatrix/${String(i)}/vehicleClass`}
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
                      <td className={TD_CLASS}>
                        <CommitInput
                          hideLabel
                          label={vphName}
                          value={String(c.vehiclesPerHour)}
                          path={`/odMatrix/${String(i)}/vehiclesPerHour`}
                          describedBy={describedBy}
                          invalidExternal={bad}
                          parse={parseVph}
                          invalidText={t('editor.demand.error.vehiclesPerHour', { row: rowNumber })}
                          onCommit={(n) => {
                            if (n !== c.vehiclesPerHour) patch(row.rowKey, { vehiclesPerHour: n });
                          }}
                        />
                      </td>
                      <td className={TD_CLASS}>
                        {availability['od.removeRow'] ? (
                          <button
                            type="button"
                            className={buttonClass('secondary', 'px-3')}
                            disabled={!editable}
                            aria-label={t('editor.od.removeRowN', { row: rowNumber })}
                            onClick={() => {
                              dispatch({ type: 'demandRowRemoved', rowKey: row.rowKey });
                            }}
                          >
                            <TrashIcon />
                            <span aria-hidden="true">{t('editor.od.remove')}</span>
                          </button>
                        ) : null}
                      </td>
                    </tr>
                    {rowIssue}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
        {canEdit && availability['od.addRow'] ? (
          <div>
            <button
              type="button"
              className={buttonClass()}
              disabled={!editable}
              data-od-path="/odMatrix"
              onClick={() => {
                dispatch({ type: 'demandRowAdded' });
              }}
            >
              {t('editor.od.addRow')}
            </button>
          </div>
        ) : null}

        <fieldset
          className="m-0 flex flex-col gap-3 rounded-md border border-line p-3"
          disabled={!editable || !availability['od.timeProfile']}
        >
          <legend className={LEGEND}>{t('editor.od.timeProfile.legend')}</legend>
          {isDefault ? <p className={BODY_TEXT}>{t('editor.od.timeProfile.default')}</p> : null}
          {canEdit ? (
            <>
              <div className="flex flex-wrap gap-4">
                <CommitInput
                  wrapperClass="w-40"
                  label={t('editor.od.timeProfile.start')}
                  value={formatClock(profile.timeWindow.startSeconds)}
                  path="/timeProfile/timeWindow"
                  inputMode="text"
                  parse={parseClock}
                  invalidText={t('editor.od.timeProfile.invalidClock')}
                  onCommit={(n) => {
                    dispatch({
                      type: 'demandTimeProfile',
                      timeProfile: withTiming(profile, { startSeconds: n }),
                    });
                  }}
                />
                <CommitInput
                  wrapperClass="w-40"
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
                />
                <CommitInput
                  wrapperClass="w-40"
                  label={t('editor.od.timeProfile.sliceMinutes')}
                  value={String(profile.sliceSeconds / 60)}
                  path="/timeProfile"
                  parse={parseMinutes}
                  invalidText={t('editor.od.timeProfile.invalidMinutes')}
                  onCommit={(n) => {
                    dispatch({
                      type: 'demandTimeProfile',
                      timeProfile: withTiming(profile, { sliceSeconds: n * 60 }),
                    });
                  }}
                />
              </div>
              <ol className="m-0 flex list-none flex-wrap gap-4 p-0">
                {slices.map((slice, k) => (
                  <li key={slice.n}>
                    <CommitInput
                      wrapperClass="w-56"
                      label={t('editor.od.timeProfile.share', {
                        n: String(slice.n),
                        start: slice.start,
                        end: slice.end,
                      })}
                      value={String(profile.sliceShares[k] ?? 0)}
                      path={k === 0 ? '/timeProfile/sliceShares' : undefined}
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
              <li>
                {t('editor.common.labelValue', {
                  label: t('editor.od.timeProfile.start'),
                  value: formatClock(profile.timeWindow.startSeconds),
                })}
              </li>
              <li>
                {t('editor.common.labelValue', {
                  label: t('editor.od.timeProfile.end'),
                  value: formatClock(profile.timeWindow.endSeconds),
                })}
              </li>
              <li>
                {t('editor.common.labelValue', {
                  label: t('editor.od.timeProfile.sliceMinutes'),
                  value: String(profile.sliceSeconds / 60),
                })}
              </li>
              {slices.map((slice, k) => (
                <li key={slice.n}>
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
          {canEdit && availability['od.seed'] ? (
            <CommitInput
              wrapperClass="w-56"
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
              {t('editor.common.labelValue', {
                label: t('editor.od.seed'),
                value: String(draft.seed),
              })}
            </p>
          )}
        </fieldset>

        <ul className={LIST} aria-label={t('editor.od.totalsLabel')}>
          {totals.map((total) => (
            <li key={total.vehicleClass}>
              {t('editor.od.classTotal', {
                className: t(classKey(total.vehicleClass)),
                vehiclesPerHour: String(total.vehiclesPerHour),
                trips: total.trips === null ? '—' : String(total.trips),
              })}
            </li>
          ))}
        </ul>
      </div>

      <footer className="flex shrink-0 justify-end gap-2 border-t border-line bg-raised px-5 py-3">
        <button type="button" className={buttonClass('primary')} onClick={onClose}>
          {t('editor.od.dialog.done')}
        </button>
      </footer>
    </dialog>
  );
}
