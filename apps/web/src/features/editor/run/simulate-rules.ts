// Simulate control rules (Requirement 30). Pure: no DOM, no network. The control sends
// `POST /runs` for the open scenario version with the documented run defaults from
// `@simtj/contracts` (seed 42, duration 3600 s; `constants/run.ts`), never a value of its own, plus `telemetry: true`.
import { DEFAULT_RUN_DURATION_SECONDS, DEFAULT_RUN_SEED, type ContractOf } from '@simtj/contracts';
import type { ClientError, RunGate } from '../../../shared';
import type { LocalMessageKey } from '../i18n/editor-messages';

export type SimulateMode = 'run' | 'applyAndRun';

export type SimulateControl =
  | { readonly kind: 'hidden' }
  | { readonly kind: 'enabled'; readonly mode: SimulateMode }
  | { readonly kind: 'disabled'; readonly reasonKey: LocalMessageKey };

export interface SimulateInputs {
  readonly mode: 'picker' | 'version' | 'area';
  readonly loadReady: boolean;
  readonly version: { readonly versionId: string; readonly demandRevisionId: string } | null;
  /** The Run_Gate the editor last published (Requirement 6.5 to 6.7, 16). */
  readonly gate: RunGate | null;
  /** `run.create` through the Control_Permission_Map (`runGate`). */
  readonly canRun: boolean;
  /** `scenarioVersion.save` through the Control_Permission_Map (`save`). */
  readonly canSave: boolean;
  readonly previewOpen: boolean;
  readonly validationErrors: number;
  readonly saveInFlight: boolean;
  readonly runInFlight: boolean;
}

/** Which Simulate control to show, and why it is disabled (Requirement 30.2 to 30.4). */
export function deriveSimulateControl(i: SimulateInputs): SimulateControl {
  if (
    !i.canRun ||
    i.mode !== 'version' ||
    !i.loadReady ||
    i.version === null ||
    i.gate === null ||
    !i.gate.visible
  ) {
    return { kind: 'hidden' };
  }
  if (i.version.demandRevisionId === '') {
    return { kind: 'disabled', reasonKey: 'editor.simulate.reason.noDemand' };
  }
  if (i.runInFlight) return { kind: 'disabled', reasonKey: 'editor.simulate.starting' };
  if (i.saveInFlight) return { kind: 'disabled', reasonKey: 'editor.simulate.reason.saving' };
  if (i.previewOpen) return { kind: 'disabled', reasonKey: 'editor.simulate.reason.preview' };
  if (i.gate.enabled) return { kind: 'enabled', mode: 'run' };
  if (i.gate.reason === 'UNSAVED_CHANGES' && i.validationErrors === 0 && i.canSave) {
    return { kind: 'enabled', mode: 'applyAndRun' };
  }
  return { kind: 'disabled', reasonKey: 'editor.simulate.reason.validation' };
}

export type CreateRunRequest = ContractOf<'CreateRunRequest'>;

/** The exact body of `POST /runs` for one scenario version, with the documented defaults. */
export function buildCreateRunRequest(i: {
  readonly projectId: CreateRunRequest['projectId'];
  readonly scenarioId: CreateRunRequest['scenarioId'];
  readonly scenarioVersionId: CreateRunRequest['scenarioVersionId'];
}): CreateRunRequest {
  return {
    projectId: i.projectId,
    scenarioId: i.scenarioId,
    scenarioVersionId: i.scenarioVersionId,
    seed: DEFAULT_RUN_SEED,
    durationSeconds: DEFAULT_RUN_DURATION_SECONDS,
    // Opt in to bounded telemetry samples so the live view can show vehicles (X-01).
    telemetry: true,
  };
}

/** The live run route of the shell (`ROUTE_PERMISSION_TABLE.live`). */
export function liveRunPath(projectId: string, runId: string): string {
  return `/projects/${encodeURIComponent(projectId)}/runs/${encodeURIComponent(runId)}/live`;
}

export interface SimulateErrorView {
  readonly messageKey: LocalMessageKey | null;
  /** True when "Retry" may send the same request again with the same Idempotency-Key. */
  readonly retry: boolean;
}

/**
 * Maps a `POST /runs` failure to copy. The two run limits share the code `RATE_LIMITED`; the
 * server text tells the daily cap from the concurrent cap, and the text itself is never shown.
 * `messageKey: null` means the shell's Error_Presenter copy is used.
 */
export function simulateErrorView(error: ClientError): SimulateErrorView {
  const envelope = error.envelope;
  const message = 'message' in envelope ? envelope.message : '';
  const retryable = envelope.retryable;
  switch (envelope.code) {
    case 'RATE_LIMITED':
      return /daily/i.test(message)
        ? { messageKey: 'editor.simulate.error.limitDaily', retry: false }
        : { messageKey: 'editor.simulate.error.limitActive', retry: retryable };
    case 'SERVICE_UNAVAILABLE':
      return /paused/i.test(message)
        ? { messageKey: 'editor.simulate.error.paused', retry: false }
        : { messageKey: 'editor.simulate.error.unavailable', retry: true };
    case 'NETWORK_REVISION_MISMATCH':
      return { messageKey: 'editor.simulate.error.mismatch', retry: false };
    case 'IDEMPOTENCY_CONFLICT':
      return { messageKey: 'editor.simulate.error.idempotency', retry: false };
    case 'VALIDATION_ERROR': {
      const paths = ('fieldErrors' in envelope ? (envelope.fieldErrors ?? []) : []).map(
        (f) => f.path,
      );
      if (paths.includes('/durationSeconds')) {
        return { messageKey: 'editor.simulate.error.duration', retry: false };
      }
      if (paths.includes('/scenarioId')) {
        return { messageKey: 'editor.simulate.error.areaTooLarge', retry: false };
      }
      return /not ready/i.test(message)
        ? { messageKey: 'editor.simulate.error.notReady', retry: false }
        : { messageKey: null, retry: false };
    }
    default:
      return { messageKey: null, retry: retryable };
  }
}
