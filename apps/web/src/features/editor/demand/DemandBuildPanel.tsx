// Demand build (Requirements 22.20 to 22.26). "Build demand" is disabled with the error count while
// the Demand_Draft has ERROR issues; while a build runs the status is shown as text and announced;
// a failure shows its code and the Error_Presenter copy; a READY build offers its revision to the
// Demand_Switch_Control. Rendered only with `demand.edit` (`demand.build` control).
import { ALERT_BOX, BODY_TEXT } from '../styles';
import { useId, type ReactElement } from 'react';
import { ErrorMessage, buttonClass } from '../../../shared';
import { useEditorT, type EditorMessageKey } from '../i18n/editor-messages';
import { WorkingIndicator } from '../shared-ui/WorkingIndicator';
import { useAvailability, useDispatch, useEditorState } from '../session/store';

const FAILURE_KEYS: Readonly<Record<string, EditorMessageKey>> = {
  DEMAND_TRIP_CAP_EXCEEDED: 'editor.demand.error.DEMAND_TRIP_CAP_EXCEEDED',
  DEMAND_UNROUTABLE_THRESHOLD: 'editor.demand.error.DEMAND_UNROUTABLE_THRESHOLD',
  OD_BUS_NOT_ALLOWED: 'editor.demand.error.OD_BUS_NOT_ALLOWED',
};

export function DemandBuildPanel(): ReactElement | null {
  const t = useEditorT();
  const state = useEditorState();
  const dispatch = useDispatch();
  const availability = useAvailability();
  const reasonId = useId();
  const draft = state.demand.draft;
  if (!availability['demand.build'] || draft === null || state.zones.networkMismatch) return null;
  const build = state.demand.build;
  const errors = state.demand.issues.length;
  const busy = build.kind === 'inFlight' || build.kind === 'polling';
  const disabled = errors > 0 || busy || state.projectGone;

  return (
    <div>
      <button
        type="button"
        className={buttonClass()}
        disabled={disabled}
        data-setup-field="buildButton"
        aria-describedby={errors > 0 ? reasonId : undefined}
        onClick={() => {
          dispatch({ type: 'demandBuildRequested' });
        }}
      >
        {t('editor.demand.build')}
      </button>
      {errors > 0 ? (
        <span id={reasonId}> {t('editor.demand.fixErrors', { count: String(errors) })}</span>
      ) : null}
      {build.kind === 'inFlight' ? (
        <WorkingIndicator
          variant="inline"
          label={t('editor.demand.buildStatus.PENDING')}
          showElapsed
        />
      ) : null}
      {build.kind === 'polling' ? (
        <WorkingIndicator
          variant="inline"
          label={t(`editor.demand.buildStatus.${build.build.status}` as EditorMessageKey, {
            demandRevisionId: '',
            code: '',
          })}
          showElapsed
        />
      ) : null}
      {build.kind === 'ready' ? (
        <p role="status" className={BODY_TEXT}>
          {t('editor.demand.buildStatus.READY', {
            demandRevisionId: build.build.demandRevisionId ?? '',
          })}
        </p>
      ) : null}
      {build.kind === 'failed' ? (
        <div role="alert" className={ALERT_BOX}>
          <p className={BODY_TEXT}>
            {t('editor.demand.buildStatus.FAILED', { code: build.build.failure?.code ?? '' })}
          </p>
          {build.build.failure !== undefined &&
          FAILURE_KEYS[build.build.failure.code] !== undefined ? (
            <p className={BODY_TEXT}>
              {t(FAILURE_KEYS[build.build.failure.code] as EditorMessageKey, { row: '' })}
            </p>
          ) : null}
          <p className={BODY_TEXT}>
            {t('errors.reference', { correlationId: build.build.correlationId })}
          </p>
        </div>
      ) : null}
      {build.kind === 'error' ? (
        <div>
          {build.error.envelope.code === 'OD_BUS_NOT_ALLOWED' ? (
            <p className={BODY_TEXT}>{t('editor.demand.error.OD_BUS_NOT_ALLOWED', { row: '' })}</p>
          ) : null}
          <ErrorMessage
            error={build.error}
            onRetry={() => {
              dispatch({ type: 'demandBuildRetry' });
            }}
          />
          <button
            type="button"
            className={buttonClass()}
            onClick={() => {
              dispatch({ type: 'demandBuildDismissed' });
            }}
          >
            {t('editor.save.dismiss')}
          </button>
        </div>
      ) : null}
    </div>
  );
}
