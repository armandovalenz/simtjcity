// Default_Demand_Panel (Requirement 27, D-15). In Area_Mode of a READY study area, for every Role:
// the status of the default synthetic demand (building, failed, absent, ready) and, when ready, the
// assumptions it was built from and its origin-destination volumes, every volume labeled "vehicles
// per hour (assumed)". The Synthetic_Demand_Banner is always present. "Retry default demand" and
// "Replace default demand" exist in the DOM only with `demand.edit` (27.7).
import type { ClientError } from '../../../shared';
import { ErrorMessage, buttonClass } from '../../../shared';
import { useId, type ReactElement } from 'react';
import { useEditorT, type EditorMessageKey } from '../i18n/editor-messages';
import type { DefaultDemand, ZoneSet } from '../session/editor-state';
import { useAvailability, useDispatch, useEditorState } from '../session/store';
import {
  BODY_TEXT,
  INLINE_ROW,
  PANEL_HEADING,
  PANEL_SECTION,
  PANEL_SUBHEADING,
  TABLE,
  TD,
  TH,
} from '../styles';
import { formatClock } from './logic/time-profile';
import { SyntheticDemandBanner } from './SyntheticDemandBanner';
/** `FAILED` with a code from the server: shown through the Error_Presenter (27.2). */
function failureError(failure: NonNullable<DefaultDemand['failure']>, correlationId: string) {
  const error: ClientError = {
    envelope: {
      code: failure.code,
      message: 'Client error.',
      correlationId,
      // The panel renders its own "Retry default demand"; the presenter adds none.
      retryable: false,
    },
    status: null,
    source: 'server',
  };
  return error;
}
const percent = (share: number): string => `${String(Math.round(share * 1000) / 10)}%`;
function zoneName(zoneSet: ZoneSet | null, matches: boolean, zoneId: string): string {
  if (zoneSet === null || !matches) return zoneId;
  return zoneSet.features.find((f) => f.properties.zoneId === zoneId)?.properties.name ?? zoneId;
}
const ROAD_CLASS_KEYS = {
  primary: 'editor.defaultDemand.roadPrimary',
  secondary: 'editor.defaultDemand.roadSecondary',
  tertiary: 'editor.defaultDemand.roadTertiary',
  other: 'editor.defaultDemand.roadOther',
} as const satisfies Record<string, EditorMessageKey>;
function Field(props: { readonly label: string; readonly children: ReactElement | string }) {
  return (
    <div className="flex flex-wrap gap-x-2">
      <dt className="text-sm font-medium text-on-surface">{props.label}</dt>
      <dd className="m-0 text-sm text-on-surface">{props.children}</dd>
    </div>
  );
}
function Assumptions(): ReactElement | null {
  const t = useEditorT();
  const state = useEditorState();
  const details = state.defaultDemand.details;
  const headingId = useId();
  const odId = useId();
  if (details.kind !== 'ready') return null;
  const { manifest, pointer, odInputs } = details;
  const profile = manifest.assumptions.defaultProfile;
  if (profile === undefined) return null;
  const unit = t('editor.defaultDemand.volumeUnit');
  const window = manifest.assumptions.timeProfile.timeWindow;
  const windowText = `${formatClock(window.startSeconds)}–${formatClock(window.endSeconds)}`;
  const volumeText = (vehiclesPerHour: number): string => `${String(vehiclesPerHour)} ${unit}`;
  const zoneSet =
    state.zones.zoneSet !== null && !state.zones.networkMismatch ? state.zones.zoneSet : null;
  const zonesMatch = zoneSet !== null && zoneSet.zoneSetRevisionId === pointer.zoneSetRevisionId;
  const split = (['passenger', 'truck'] as const)
    .map((c) =>
      t('editor.common.labelValue', {
        label: t(`editor.vehicleClass.${c}`),
        value: percent(profile.vehicleClassSplit[c]),
      }),
    )
    .join(' · ');
  return (
    <>
      <h4 className={PANEL_SUBHEADING} id={headingId}>
        {t('editor.defaultDemand.assumptionsHeading')}
      </h4>
      <dl className="m-0 flex flex-col gap-1" aria-labelledby={headingId}>
        <Field label={t('editor.defaultDemand.fieldVersion')}>
          {manifest.assumptionsVersion ?? ''}
        </Field>
        <Field label={t('editor.defaultDemand.fieldWindow')}>{windowText}</Field>
        <Field label={t('editor.defaultDemand.fieldSeed')}>{String(manifest.seed)}</Field>
        <Field label={t('editor.defaultDemand.fieldClassSplit')}>{split}</Field>
        <Field label={t('editor.defaultDemand.fieldRatePerLane')}>
          <ul className="m-0 list-none p-0">
            {(Object.keys(ROAD_CLASS_KEYS) as Array<keyof typeof ROAD_CLASS_KEYS>).map((k) => (
              <li key={k}>
                {t('editor.common.labelValue', {
                  label: t(ROAD_CLASS_KEYS[k]),
                  value: `${String(profile.ratePerLaneVehiclesPerHour[k])} ${unit}`,
                })}
              </li>
            ))}
          </ul>
        </Field>
        <Field label={t('editor.defaultDemand.fieldThrough')}>
          {percent(profile.throughTrafficShare)}
        </Field>
        <Field label={t('editor.defaultDemand.fieldIntrazonal')}>
          {percent(profile.intrazonalShare)}
        </Field>
        <Field label={t('editor.defaultDemand.fieldGateways')}>
          {t('editor.defaultDemand.gatewaysValue', {
            used: String(profile.gatewayCapacities.length),
            excluded: String(profile.excludedGatewayEdges),
          })}
        </Field>
      </dl>
      <table className={TABLE} aria-labelledby={odId}>
        <caption id={odId} className="pb-2 text-left text-sm font-medium text-on-surface">
          {t('editor.defaultDemand.odHeading')}
        </caption>
        <thead>
          <tr>
            <th scope="col" className={TH}>
              {t('editor.desireLines.column.origin')}
            </th>
            <th scope="col" className={TH}>
              {t('editor.desireLines.column.destination')}
            </th>
            <th scope="col" className={TH}>
              {t('editor.od.column.vehicleClass')}
            </th>
            <th scope="col" className={TH}>
              {t('editor.desireLines.column.volume')}
            </th>
          </tr>
        </thead>
        <tbody>
          {odInputs.odMatrix.map((cell) => (
            <tr key={`${cell.originZoneId}|${cell.destinationZoneId}|${cell.vehicleClass}`}>
              <td className={TD}>{zoneName(zoneSet, zonesMatch, cell.originZoneId)}</td>
              <td className={TD}>{zoneName(zoneSet, zonesMatch, cell.destinationZoneId)}</td>
              <td className={TD}>{t(`editor.vehicleClass.${cell.vehicleClass}`)}</td>
              <td className={TD}>{volumeText(cell.vehiclesPerHour)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
export function DefaultDemandPanel(): ReactElement | null {
  const t = useEditorT();
  const state = useEditorState();
  const dispatch = useDispatch();
  const availability = useAvailability();
  const headingId = useId();
  if (state.mode !== 'area' || state.load.kind !== 'ready' || state.area === null) return null;
  if (state.area.area.status !== 'READY') return null;
  const dd = state.defaultDemand;
  const cur = dd.current;
  const details = dd.details;
  let status: ReactElement;
  if (dd.poll.kind === 'failed') {
    status = <ErrorMessage error={dd.poll.error} />;
  } else if (cur === null) {
    status = (
      <p role="status" className={BODY_TEXT}>
        {t('editor.defaultDemand.absent')}
      </p>
    );
  } else if (cur.status === 'PENDING' || cur.status === 'BUILDING') {
    status = (
      <p role="status" className={BODY_TEXT}>
        {dd.poll.kind === 'exhausted'
          ? t('editor.defaultDemand.stillBuilding')
          : t('editor.defaultDemand.building')}
      </p>
    );
  } else if (cur.status === 'FAILED') {
    status = (
      <>
        <p role="status" className={BODY_TEXT}>
          {t('editor.defaultDemand.failed')}
        </p>
        {cur.failure === undefined ? null : (
          <ErrorMessage error={failureError(cur.failure, dd.correlationId)} />
        )}
      </>
    );
  } else if (details.kind === 'invalid') {
    status = (
      <p role="alert" className={BODY_TEXT}>
        {t('editor.defaultDemand.invalid')}
      </p>
    );
  } else if (details.kind === 'failed') {
    status = <ErrorMessage error={details.error} />;
  } else if (details.kind === 'ready') {
    status = <Assumptions />;
  } else {
    status = (
      <p role="status" className={BODY_TEXT}>
        {t('editor.defaultDemand.loading')}
      </p>
    );
  }
  const canRetry =
    availability['defaultDemand.retry'] &&
    (cur === null || (cur.status === 'FAILED' && cur.failure?.retryable === true));
  const canReplace = availability['defaultDemand.replace'] && cur?.status === 'READY';
  const busy = dd.retry.kind === 'inFlight' || state.projectGone;
  return (
    <section
      className={PANEL_SECTION}
      aria-labelledby={headingId}
      // A Tab stop, so the panel is reached by keyboard even when it has no control (27.1).
      tabIndex={0}
    >
      <h3 className={PANEL_HEADING} id={headingId}>
        {t('editor.defaultDemand.heading')}
      </h3>
      <SyntheticDemandBanner sticky={false} />
      {status}
      {dd.retry.kind === 'failed' ? <ErrorMessage error={dd.retry.error} /> : null}
      {canRetry || canReplace ? (
        <div className={INLINE_ROW}>
          {canRetry ? (
            <button
              type="button"
              className={buttonClass('primary')}
              disabled={busy}
              onClick={() => {
                dispatch({ type: 'defaultDemandRetry' });
              }}
            >
              {t('editor.defaultDemand.retry')}
            </button>
          ) : null}
          {canReplace ? (
            <button
              type="button"
              className={buttonClass()}
              disabled={details.kind !== 'ready' || state.projectGone}
              onClick={() => {
                dispatch({ type: 'defaultDemandReplace' });
                // The OD_Table_Editor opens with the default as its starting point (27.10).
                window.setTimeout(() => {
                  document.getElementById('ed-od-h')?.focus();
                }, 0);
              }}
            >
              {t('editor.defaultDemand.replace')}
            </button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
