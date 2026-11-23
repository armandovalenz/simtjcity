// Simulate control (Requirement 30): the primary "Simulate" button of the editor top bar. It
// confirms the run parameters, then sends `POST /runs` for the open scenario version and moves to
// the live run route. With unsaved changes it offers "Apply changes and simulate": save first, then
// run the new version. A retry reuses the Idempotency-Key of the failed attempt (30.9).
import { useEffect, useId, useRef, useState, type ReactElement } from 'react';
import { useNavigate } from 'react-router';
import {
  Banner,
  ConfirmDialog,
  DataChip,
  Icon,
  ErrorMessage,
  announce,
  buttonClass,
  newCorrelationId,
  newIdempotencyKey,
  useApiClient,
  type ClientError,
} from '../../../shared';
import { runsCreate } from '../endpoints';
import { useEditorT } from '../i18n/editor-messages';
import { hasUnsavedChanges } from '../session/editor-state';
import { useAvailability, useDispatch, useEditorState } from '../session/store';
import { BULLET_LIST } from '../styles';
import {
  buildCreateRunRequest,
  deriveSimulateControl,
  liveRunPath,
  simulateErrorView,
} from './simulate-rules';
import { rememberStartedRun } from './run-chip-rules';

type Flow =
  | { readonly kind: 'idle' }
  | { readonly kind: 'confirming' }
  /** Waiting for the save of "Apply changes and simulate" to give the new version. */
  | { readonly kind: 'saving'; readonly fromVersionId: string }
  | { readonly kind: 'submitting' }
  | { readonly kind: 'failed'; readonly error: ClientError; readonly versionId: string };

interface Attempt {
  readonly body: string;
  readonly key: string;
}

export interface SimulateControlProps {
  /** Called with the new run id right after the server accepted the run. */
  readonly onStarted?: (runId: string) => void;
}
export function SimulateControl(props: SimulateControlProps = {}): ReactElement | null {
  const t = useEditorT();
  const state = useEditorState();
  const dispatch = useDispatch();
  const availability = useAvailability();
  const api = useApiClient();
  const navigate = useNavigate();
  const [flow, setFlow] = useState<Flow>({ kind: 'idle' });
  const attempt = useRef<Attempt | null>(null);
  const sawSaveInFlight = useRef(false);
  const reasonId = useId();
  const loaded = state.version;
  const errors = (state.validation?.issues ?? []).filter((i) => i.severity === 'ERROR').length;
  const control = deriveSimulateControl({
    mode: state.mode,
    loadReady: state.load.kind === 'ready',
    version:
      loaded === null
        ? null
        : {
            versionId: loaded.version.versionId,
            demandRevisionId: loaded.version.demandRevisionId,
          },
    gate: state.lastRunGate,
    canRun: availability.runGate,
    canSave: availability.save,
    previewOpen: state.preview !== null,
    validationErrors: errors,
    saveInFlight: state.save.kind === 'inFlight' || flow.kind === 'saving',
    runInFlight: flow.kind === 'submitting',
  });

  const submit = async (versionId: string): Promise<void> => {
    if (loaded === null) return;
    const body = buildCreateRunRequest({
      projectId: state.projectId,
      scenarioId: loaded.scenario.scenarioId,
      scenarioVersionId: versionId,
    });
    const serialized = JSON.stringify(body);
    // One Idempotency-Key per logical attempt: a retry of the same body keeps it (30.9), a new
    // body (another version) gets a new one, because the server rejects a key with a different body.
    if (attempt.current?.body !== serialized) {
      attempt.current = { body: serialized, key: newIdempotencyKey() };
    }
    setFlow({ kind: 'submitting' });
    announce(t('editor.simulate.starting'));
    const result = await api.send(runsCreate, {
      body,
      idempotencyKey: attempt.current.key,
      correlationId: newCorrelationId(),
    });
    if (result.ok) {
      attempt.current = null;
      setFlow({ kind: 'idle' });
      rememberStartedRun(loaded.scenario.scenarioId, result.data.runId);
      props.onStarted?.(result.data.runId);
      void navigate(liveRunPath(state.projectId, result.data.runId));
      return;
    }
    setFlow({ kind: 'failed', error: result.error, versionId });
  };
  const submitRef = useRef(submit);
  submitRef.current = submit;

  // "Apply changes and simulate": run the version the save produced, or stop if the save did not.
  useEffect(() => {
    if (flow.kind !== 'saving') {
      sawSaveInFlight.current = false;
      return;
    }
    if (state.save.kind === 'inFlight') {
      sawSaveInFlight.current = true;
      return;
    }
    if (state.save.kind === 'failed' || state.save.kind === 'conflict') {
      setFlow({ kind: 'idle' });
      return;
    }
    if (loaded === null || !sawSaveInFlight.current) return;
    if (loaded.version.versionId !== flow.fromVersionId && !hasUnsavedChanges(state)) {
      void submitRef.current(loaded.version.versionId);
    } else {
      setFlow({ kind: 'idle' });
    }
  }, [flow, state, loaded]);

  if (control.kind === 'hidden' || loaded === null) return null;
  const mode = control.kind === 'enabled' ? control.mode : 'run';
  const label = t(mode === 'applyAndRun' ? 'editor.simulate.applyAndRun' : 'editor.simulate.run');
  const failure = flow.kind === 'failed' ? flow : null;
  const view = failure === null ? null : simulateErrorView(failure.error);
  const confirmOpen = flow.kind === 'confirming';
  const defaults = buildCreateRunRequest({
    projectId: state.projectId,
    scenarioId: loaded.scenario.scenarioId,
    scenarioVersionId: loaded.version.versionId,
  });
  const seconds = defaults.durationSeconds ?? 0;

  return (
    <>
      <button
        type="button"
        className={buttonClass('primary')}
        disabled={control.kind !== 'enabled' || (flow.kind !== 'idle' && flow.kind !== 'failed')}
        aria-describedby={control.kind === 'disabled' ? reasonId : undefined}
        onClick={() => {
          setFlow({ kind: 'confirming' });
        }}
      >
        <Icon name="play-circle" />
        {label}
      </button>
      {control.kind === 'disabled' ? (
        <span id={reasonId} className="text-xs text-muted">
          {t(control.reasonKey)}
        </span>
      ) : null}
      {confirmOpen ? (
        <ConfirmDialog
          open
          title={t('editor.simulate.confirm.title')}
          body={
            <>
              <ul className={BULLET_LIST}>
                <li>{t('editor.simulate.confirm.scenario', { name: loaded.scenario.name })}</li>
                <li>
                  {mode === 'applyAndRun'
                    ? t('editor.simulate.confirm.versionNew')
                    : t('editor.simulate.confirm.version', { versionId: loaded.version.versionId })}
                </li>
                <li>
                  {t('editor.simulate.confirm.network', {
                    networkRevisionId: loaded.version.networkRevisionId,
                  })}
                </li>
                <li>
                  {t('editor.simulate.confirm.duration', {
                    minutes: String(seconds / 60),
                    seconds: String(seconds),
                  })}
                </li>
                <li>{t('editor.simulate.confirm.seed', { seed: String(defaults.seed ?? '') })}</li>
              </ul>
              <p className="m-0 mt-3 flex flex-wrap gap-2">
                <DataChip kind="synthetic" className="normal-case">
                  {t('editor.disclosure.syntheticDemand', {
                    demandRevisionId: loaded.version.demandRevisionId,
                  })}
                </DataChip>
                <DataChip kind="simulated" className="normal-case">
                  {t('editor.simulate.confirm.simulated')}
                </DataChip>
              </p>
            </>
          }
          confirmLabel={label}
          onConfirm={() => {
            if (mode === 'applyAndRun') {
              setFlow({ kind: 'saving', fromVersionId: loaded.version.versionId });
              dispatch({ type: 'saveRequested' });
            } else {
              void submit(loaded.version.versionId);
            }
          }}
          onCancel={() => {
            setFlow({ kind: 'idle' });
          }}
        />
      ) : null}
      {failure !== null && view !== null ? (
        <div className="basis-full" data-testid="simulate-error">
          {view.messageKey === null ? (
            <ErrorMessage
              error={failure.error}
              {...(view.retry
                ? {
                    onRetry: () => {
                      void submit(failure.versionId);
                    },
                  }
                : {})}
            />
          ) : (
            <Banner tone="danger">
              <p className="m-0 font-medium">{t(view.messageKey)}</p>
              <p className="m-0 mt-2 font-mono text-xs text-muted">
                {t('errors.reference', { correlationId: failure.error.envelope.correlationId })}
              </p>
              {view.retry ? (
                <button
                  type="button"
                  className={`${buttonClass()} mt-3`}
                  onClick={() => {
                    void submit(failure.versionId);
                  }}
                >
                  {t('editor.simulate.retry')}
                </button>
              ) : null}
            </Banner>
          )}
        </div>
      ) : null}
    </>
  );
}
