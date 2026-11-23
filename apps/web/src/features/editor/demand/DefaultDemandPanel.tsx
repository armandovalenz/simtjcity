// Default_Demand_Panel (Requirement 27, D-15). In Area_Mode of a READY study area, for every Role:
// the status of the default synthetic demand (building, failed, absent, ready) and, when ready, the
// assumptions it was built from and its origin-destination volumes, every volume labeled "vehicles
// per hour (assumed)". The Synthetic_Demand_Banner is always present. "Retry default demand" and
// "Replace default demand" exist in the DOM only with `demand.edit` (27.7).
import { ErrorMessage, Icon, buttonClass } from '../../../shared';
import { useId, useRef, type ReactElement } from 'react';
import { CreateScenarioDialog } from '../area-mode/CreateScenarioDialog';
import { useEditorT, type EditorMessageKey } from '../i18n/editor-messages';
import { WorkingIndicator } from '../shared-ui/WorkingIndicator';
import { useSetupFocus } from '../setup/focus/setup-focus';
import type { ZoneSet } from '../session/editor-state';
import { useAvailability, useDispatch, useEditorState } from '../session/store';
import {
  BODY_TEXT,
  INLINE_ROW,
  MUTED_TEXT,
  PANEL_HEADING,
  PANEL_SECTION,
  PANEL_SUBHEADING,
  TABLE,
  TD,
  TH,
} from '../styles';
import { formatClock } from './logic/time-profile';
import { SyntheticDemandBanner } from './SyntheticDemandBanner';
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
  // Motorcycle appears only when the profile carries it (`default-demand-1.1.0` and later).
  const splitClasses =
    profile.vehicleClassSplit.motorcycle === undefined
      ? (['passenger', 'truck'] as const)
      : (['passenger', 'motorcycle', 'truck'] as const);
  const split = splitClasses
    .map((c) =>
      t('editor.common.labelValue', {
        label: t(`editor.vehicleClass.${c}`),
        value: percent(profile.vehicleClassSplit[c] ?? 0),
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
        {profile.motorcycleVehiclesPerHour === undefined ? null : (
          <Field label={t('editor.defaultDemand.fieldMotorcycleVolume')}>
            {volumeText(profile.motorcycleVehiclesPerHour)}
          </Field>
        )}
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
function StepMark(props: { readonly done: boolean }): ReactElement {
  return (
    <span
      aria-hidden="true"
      className="flex w-5 shrink-0 items-center justify-center font-semibold text-on-surface"
    >
      {props.done ? <Icon name="check" /> : '○'}
    </span>
  );
}
function Step(props: {
  readonly done: boolean;
  readonly title: string;
  readonly status: string;
  readonly children?: ReactElement | null;
}): ReactElement {
  const statusText = [': ', props.status].join('');
  return (
    <li className="flex min-w-0 flex-col gap-2">
      <div className="flex min-w-0 items-start gap-2">
        <StepMark done={props.done} />
        <span className="min-w-0 break-words text-sm font-medium text-on-surface">
          {props.title}
          <span className="font-normal">{statusText}</span>
        </span>
      </div>
      {props.children === null || props.children === undefined ? null : (
        <div className="flex min-w-0 flex-col gap-2 pl-7">{props.children}</div>
      )}
    </li>
  );
}
/** "Replace default demand" (27.10): lives in the advanced section, with `demand.edit` and READY. */
export function ReplaceDefaultDemand(): ReactElement | null {
  const t = useEditorT();
  const { reveal } = useSetupFocus();
  const state = useEditorState();
  const dispatch = useDispatch();
  const availability = useAvailability();
  if (state.mode !== 'area' || !availability['defaultDemand.replace']) return null;
  if (state.defaultDemand.current?.status !== 'READY') return null;
  return (
    <button
      type="button"
      className={buttonClass()}
      disabled={state.defaultDemand.details.kind !== 'ready' || state.projectGone}
      onClick={() => {
        dispatch({ type: 'defaultDemandReplace' });
        // The OD_Table_Editor opens with the default as its starting point (27.10).
        // The draft lives in the Trips step, Advanced view: open it, then focus its heading.
        reveal({ step: 'trips', tripsView: 'advanced', focus: 'id:ed-od-h' });
        window.setTimeout(() => {
          document.getElementById('ed-od-h')?.focus();
        }, 0);
      }}
    >
      {t('editor.defaultDemand.replace')}
    </button>
  );
}
/**
 * Area preparation (Requirement 27, D-15): one card with a three-step checklist. In Area_Mode of a
 * READY study area: network ready, default synthetic demand (building, failed, ready with a summary
 * and its assumptions) and the base scenario (one click, or "Options" for the dialog). The
 * Synthetic_Demand_Banner is always present. "Retry" exists in the DOM only with `demand.edit`.
 */
export function DefaultDemandPanel(): ReactElement | null {
  const t = useEditorT();
  const state = useEditorState();
  const dispatch = useDispatch();
  const availability = useAvailability();
  const headingId = useId();
  const optionsRef = useRef<HTMLButtonElement>(null);
  if (state.mode !== 'area' || state.load.kind !== 'ready' || state.area === null) return null;
  if (state.area.area.status !== 'READY') return null;
  const dd = state.defaultDemand;
  const cur = dd.current;
  const details = dd.details;
  const building =
    cur !== null &&
    (cur.status === 'PENDING' || cur.status === 'BUILDING') &&
    dd.poll.kind !== 'failed';
  const failed = cur?.status === 'FAILED' || dd.poll.kind === 'failed';
  const ready = cur?.status === 'READY' && details.kind === 'ready';
  let demandStatus: string;
  let demandBody: ReactElement | null = null;
  if (ready) {
    const od = details.odInputs.odMatrix;
    const zones = new Set<string>();
    let trips = 0;
    for (const cell of od) {
      zones.add(cell.originZoneId);
      zones.add(cell.destinationZoneId);
      trips += cell.vehiclesPerHour;
    }
    demandStatus = t('editor.prep.demand.ready');
    demandBody = (
      <>
        <p className={BODY_TEXT}>
          {t('editor.prep.demand.summary', {
            zones: String(zones.size),
            trips: String(trips),
            version: details.manifest.assumptionsVersion ?? '',
          })}
        </p>
        <details className="min-w-0">
          <summary className="cursor-pointer text-sm font-medium text-on-surface">
            {t('editor.prep.assumptions.view')}
          </summary>
          <div className="mt-2 flex min-w-0 flex-col gap-3">
            <Assumptions />
          </div>
        </details>
      </>
    );
  } else if (failed) {
    demandStatus = t('editor.prep.demand.failed');
    const retryable =
      availability['defaultDemand.retry'] &&
      (cur === null || cur.status !== 'FAILED' || cur.failure?.retryable === true);
    demandBody = (
      <>
        <p role="alert" className={BODY_TEXT}>
          {t('editor.prep.demand.failedHelp')}
        </p>
        {dd.poll.kind === 'failed' ? <ErrorMessage error={dd.poll.error} /> : null}
        <p className={MUTED_TEXT}>{t('errors.reference', { correlationId: dd.correlationId })}</p>
        {retryable ? (
          <div className={INLINE_ROW}>
            <button
              type="button"
              className={buttonClass('primary')}
              disabled={dd.retry.kind === 'inFlight' || state.projectGone}
              onClick={() => {
                dispatch({ type: 'defaultDemandRetry' });
              }}
            >
              {t('editor.defaultDemand.retry')}
            </button>
          </div>
        ) : null}
      </>
    );
  } else if (cur === null) {
    demandStatus = t('editor.prep.demand.absent');
    demandBody = availability['defaultDemand.retry'] ? (
      <div className={INLINE_ROW}>
        <button
          type="button"
          className={buttonClass('primary')}
          disabled={dd.retry.kind === 'inFlight' || state.projectGone}
          onClick={() => {
            dispatch({ type: 'defaultDemandRetry' });
          }}
        >
          {t('editor.defaultDemand.retry')}
        </button>
      </div>
    ) : null;
  } else if (cur.status === 'READY' && details.kind === 'invalid') {
    demandStatus = t('editor.prep.demand.failed');
    demandBody = (
      <p role="alert" className={BODY_TEXT}>
        {t('editor.defaultDemand.invalid')}
      </p>
    );
  } else if (cur.status === 'READY' && details.kind === 'failed') {
    demandStatus = t('editor.prep.demand.failed');
    demandBody = <ErrorMessage error={details.error} />;
  } else {
    demandStatus = t('editor.prep.demand.building');
    demandBody =
      building && dd.poll.kind === 'exhausted' ? (
        <p role="status" className={BODY_TEXT}>
          {t('editor.defaultDemand.stillBuilding')}
        </p>
      ) : (
        <WorkingIndicator
          variant="inline"
          label={building ? t('editor.defaultDemand.building') : t('editor.defaultDemand.loading')}
          showElapsed={building}
        />
      );
  }
  const canCreate = availability['createScenario.open'];
  const baseName = t('editor.prep.scenario.name');
  return (
    <>
      <section
        className={PANEL_SECTION}
        aria-labelledby={headingId}
        id="ed-prep-region"
        // A Tab stop, so the card is reached by keyboard even when it has no control (27.1).
        tabIndex={0}
      >
        <h3 className={PANEL_HEADING} id={headingId}>
          {t('editor.prep.heading')}
        </h3>
        <p className={BODY_TEXT}>{t('editor.areaMode.banner')}</p>
        <SyntheticDemandBanner sticky={false} />
        <ol className="m-0 flex list-none flex-col gap-3 p-0" aria-label={t('editor.prep.heading')}>
          <Step
            done
            title={t('editor.prep.step.network')}
            status={t('editor.prep.network.ready')}
          />
          <Step done={ready} title={t('editor.prep.step.demand')} status={demandStatus}>
            {demandBody}
          </Step>
          <Step
            done={false}
            title={t('editor.prep.step.scenario')}
            status={ready ? t('editor.prep.scenario.todo') : t('editor.prep.scenario.waiting')}
          >
            {canCreate ? (
              <>
                <div className={INLINE_ROW}>
                  {ready ? (
                    <button
                      type="button"
                      className={buttonClass('primary')}
                      disabled={state.projectGone || state.createScenario?.quick === true}
                      onClick={() => {
                        dispatch({ type: 'createScenarioQuick', name: baseName });
                      }}
                    >
                      {t('editor.prep.scenario.create')}
                    </button>
                  ) : null}
                  <button
                    ref={optionsRef}
                    type="button"
                    className={buttonClass()}
                    disabled={state.projectGone}
                    onClick={() => {
                      dispatch({ type: 'createScenarioOpened', name: baseName });
                    }}
                  >
                    {t('editor.prep.scenario.options')}
                  </button>
                </div>
              </>
            ) : null}
          </Step>
        </ol>
        {dd.retry.kind === 'failed' ? <ErrorMessage error={dd.retry.error} /> : null}
      </section>
      {canCreate ? <CreateScenarioDialog returnFocusTo={optionsRef} /> : null}
    </>
  );
}
