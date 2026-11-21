// Step 5, Build traffic (scenario-setup-ux R7). Review, progress, then a result in plain words.
// A failed build is never shown as success (R7.6): the failure branch renders the Error_Presenter
// copy with its correlation ID and a button to the step that fixes it. The Working_Patch_Set is not
// touched by anything here. The build request itself needs 2d-editor task 18; until then
// `actions.build` is undefined and the button shows a visible reason.
import { useState, type ReactElement } from 'react';
import { ConfirmDialog, ErrorMessage, useT, type MessageKey } from '../../../../shared';
import { countChoices } from '../entrances/choice';
import { fixStepFor } from '../build-fix/error-step';
import type { SetupActions, SetupModel } from '../model/setup-model';
import { useModalSlot } from '../modal-slot';
import { TechnicalDetails } from '../TechnicalDetails';
import { totalTrips } from '../trips/simple-view';
export interface BuildStepProps {
  readonly model: SetupModel;
  readonly actions: SetupActions;
  /** The user holds `demand.edit` (`demand.build`). */
  readonly canBuild: boolean;
  /** Steps 2 to 4 are done, so building is allowed. */
  readonly ready: boolean;
  /** The scenario already has a traffic setup, so building replaces it and needs a confirmation. */
  readonly replacesTrafficSetup?: boolean;
}
const STATUS_KEY: Readonly<Record<string, MessageKey>> = {
  SENDING: 'editor.setup.build.status.SENDING',
  PENDING: 'editor.setup.build.status.PENDING',
  BUILDING: 'editor.setup.build.status.BUILDING',
  CHECKING: 'editor.setup.build.status.CHECKING',
};

const BLOCK_KEY: Readonly<Record<string, MessageKey>> = {
  noPlaces: 'editor.setup.build.block.noPlaces',
  unsavedPlaces: 'editor.setup.build.block.unsavedPlaces',
  hasErrors: 'editor.setup.build.block.hasErrors',
  noTrips: 'editor.setup.build.block.noTrips',
  inFlight: 'editor.setup.build.block.inFlight',
};

const STEP_TITLE = {
  area: 'editor.setup.step.area.title',
  places: 'editor.setup.step.places.title',
  entrances: 'editor.setup.step.entrances.title',
  trips: 'editor.setup.step.trips.title',
} as const;
export function BuildStep(props: BuildStepProps): ReactElement {
  const t = useT();
  const { model, actions } = props;
  const [confirming, setConfirming] = useState(false);
  const granted = useModalSlot('buildConfirm', confirming);
  const enters = model.places.reduce((n, p) => n + countChoices(p).enters, 0);
  const leaves = model.places.reduce((n, p) => n + countChoices(p).leaves, 0);
  const build = model.build;
  const reason = !props.canBuild
    ? t('editor.setup.build.noPermission')
    : !props.ready
      ? t('editor.setup.build.notReady')
      : actions.build === undefined
        ? t('editor.setup.stub.action')
        : model.buildBlock !== null
          ? t(BLOCK_KEY[model.buildBlock] ?? 'editor.setup.build.notReady')
          : null;
  const disabled = build.kind === 'inFlight' || reason !== null;
  const run = (): void => {
    if (props.replacesTrafficSetup === true) setConfirming(true);
    else actions.build?.();
  };
  const failureCode = build.kind === 'failed' ? build.error.envelope.code : null;
  const fix = failureCode === null ? null : fixStepFor(failureCode);
  const retry =
    build.kind === 'failed' && build.retryable === true ? actions.retryBuild : actions.build;
  const retryProps = retry === undefined ? {} : { onRetry: retry };
  return (
    <div>
      <p>{t('editor.setup.build.lead')}</p>
      {model.available ? null : <p role="note">{t('editor.setup.stub.dataNotLoaded')}</p>}
      <ul>
        <li>{t('editor.setup.build.reviewPlaces', { count: String(model.places.length) })}</li>
        <li>
          {t('editor.setup.build.reviewEntrances', {
            enters: String(enters),
            leaves: String(leaves),
          })}
        </li>
        <li>
          {t('editor.setup.build.reviewTrips', {
            trips: String(totalTrips(model.draft, model.hours)),
          })}
        </li>
        <li>{t('editor.setup.build.reviewWindow', { hours: String(model.hours) })}</li>
      </ul>
      <p>{t('editor.setup.build.synthetic')}</p>
      {props.canBuild ? (
        <div>
          <button
            type="button"
            data-setup-field="buildButton"
            disabled={disabled}
            aria-describedby="ed-build-reason"
            onClick={run}
          >
            {t('editor.setup.build.action')}
          </button>{' '}
          <span id="ed-build-reason">{reason}</span>
        </div>
      ) : (
        <p>{t('editor.setup.build.noPermission')}</p>
      )}
      {build.kind === 'none' ? <p>{t('editor.setup.build.noResult')}</p> : null}
      {build.kind === 'inFlight' ? (
        <p role="status">
          {t('editor.setup.build.inFlight', {
            status: (() => {
              const key = STATUS_KEY[build.status];
              return key === undefined ? build.status : t(key);
            })(),
          })}
        </p>
      ) : null}
      {build.kind === 'inFlight' && build.readError !== undefined && build.readError !== null ? (
        <p role="note">
          {t('editor.setup.build.pollError')}{' '}
          {t('errors.reference', { correlationId: build.readError.envelope.correlationId })}
        </p>
      ) : null}
      {build.kind === 'succeeded' ? (
        <div role="status">
          <p>{t('editor.setup.build.ready')}</p>
          {build.routedTrips === null || build.unroutableTrips === null ? (
            <>
              {build.requestedTrips === undefined ? null : (
                <p>{t('editor.setup.build.requested', { trips: String(build.requestedTrips) })}</p>
              )}
              <p role="note">{t('editor.setup.build.routingUnknown')}</p>
            </>
          ) : (
            <p>
              {t('editor.setup.build.counts', {
                routed: String(build.routedTrips),
                unroutable: String(build.unroutableTrips),
              })}
            </p>
          )}
          <TechnicalDetails>
            <p>{t('editor.setup.build.technical', { id: build.demandRevisionId })}</p>
          </TechnicalDetails>
        </div>
      ) : null}
      {build.kind === 'failed' ? (
        <div role="alert">
          <p>{t('editor.setup.build.failed')}</p>
          {/* The Error_Presenter shows "Try again" for a retryable error: it retries the same
              attempt (same key) or reads the build again; otherwise it starts a new build. */}
          <ErrorMessage error={build.error} {...retryProps} />
          {failureCode === 'DEMAND_UNROUTABLE_THRESHOLD' ? (
            <p>{t('editor.setup.build.fixUnroutable')}</p>
          ) : null}
          {fix !== null && fix !== 'area' ? (
            <button
              type="button"
              onClick={() => {
                actions.goToStep?.(fix);
              }}
              disabled={actions.goToStep === undefined}
            >
              {t('editor.setup.todo.goTo', { step: t(STEP_TITLE[fix]) })}
            </button>
          ) : null}
        </div>
      ) : null}
      <ConfirmDialog
        open={granted}
        title={t('editor.setup.build.confirmTitle')}
        body={t('editor.setup.build.confirmBody')}
        confirmLabel={t('editor.setup.build.action')}
        onConfirm={() => {
          setConfirming(false);
          actions.build?.();
        }}
        onCancel={() => {
          setConfirming(false);
        }}
      />
    </div>
  );
}
