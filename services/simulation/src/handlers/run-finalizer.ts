// `run-finalizer` (design "Lifecycle_Handlers"; Requirements 5, 16.4, 17). Runs after the
// SUMO task stopped, whatever the reason. A zero exit code only starts the verification:
// the run is SUCCEEDED when `verifyRunOutputs` passes and for no other reason. This is the
// only module that writes SUCCEEDED (a static test enforces it).
import {
  RunInputManifestSchema,
  parseContract,
  runOutputKey,
  runResultManifestKey,
  type FailureCategory,
  type ErrorCode,
  type Run,
  type RunMeasurements,
  type RunStatus,
} from '@simtj/contracts';
import { parseJsonDocument } from '../api/admission.js';
import { runFinalizerDeps } from '../runtime.js';
import type { Prices } from '../api/limits.js';
import {
  DEFAULT_MESSAGE_BY_CATEGORY,
  mapExitCode,
  readTaskStop,
  type TaskStop,
} from '../finalize/exit-codes.js';
import { computeMeasurements, emitMeasurements } from '../finalize/measurements.js';
import { verifyRunOutputs, type ObjectReader } from '../finalize/verify.js';
import { loadRun } from '../lifecycle/load-run.js';
import { parseStateInput, type StateInput } from '../lifecycle/state-input.js';
import { terminateRun } from '../lifecycle/terminate.js';
import { isTerminalStatus, transition, type TransitionDeps } from '../lifecycle/transition.js';
import type { Metrics } from '../ports/metrics.js';
import type { ObjectStore } from '../ports/object-store.js';

export interface RunFinalizerDeps extends TransitionDeps {
  readonly objects: ObjectStore;
  readonly metrics: Metrics;
  readonly prices: { getPrices(): Promise<Prices> };
  /** Value of the `environment` EMF dimension. */
  readonly environment: string;
}

export interface FinalizerOutput {
  readonly finalization: { readonly status: RunStatus };
}

interface Failure {
  readonly category: FailureCategory;
  readonly code: ErrorCode;
  readonly message: string;
}

async function measure(
  deps: RunFinalizerDeps,
  stop: TaskStop,
  run: Run,
): Promise<RunMeasurements | undefined> {
  let prices: Prices = {};
  try {
    prices = await deps.prices.getPrices();
  } catch {
    deps.log.warn('PRICE_UNAVAILABLE', { runId: run.runId, correlationId: run.correlationId });
  }
  const result = computeMeasurements(stop, run.createdAt, prices);
  if (result.priceUnavailable) {
    deps.log.warn('PRICE_UNAVAILABLE', { runId: run.runId, correlationId: run.correlationId });
  }
  if (result.measurements !== undefined) {
    emitMeasurements(deps.metrics, deps.environment, result.measurements);
  }
  return result.measurements;
}

/**
 * Failure for a non-zero (or missing) exit code: the category is fixed by the exit code; the
 * code and templated message come from `runner-failure.json` only when its `exitCode` is the
 * container's own (design step 3).
 */
async function failureForExit(
  deps: RunFinalizerDeps,
  state: StateInput,
  exitCode: number | null,
): Promise<Failure> {
  const mapped = mapExitCode(exitCode);
  if (mapped.category === 'OK') throw new TypeError('a zero exit code has no failure mapping');
  const fallback: Failure = {
    category: mapped.category,
    code: mapped.code,
    message: DEFAULT_MESSAGE_BY_CATEGORY[mapped.category],
  };
  if (exitCode === null) return fallback;
  const bytes = await deps.objects.get(
    runOutputKey({ projectId: state.projectId, runId: state.runId, name: 'runner-failure.json' }),
  );
  if (bytes === undefined) return fallback;
  let json: unknown;
  try {
    json = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return fallback;
  }
  const report = parseContract('RunnerFailureReport', json);
  if (!report.ok || report.value.exitCode !== exitCode || report.value.runId !== state.runId) {
    return fallback;
  }
  return { category: mapped.category, code: report.value.code, message: report.value.message };
}

/**
 * @param allowFakeEngine true only in test harnesses. The production `handler` below passes
 * the literal `false` (16.4); a static test fails on any other value in `src/`.
 */
export async function runFinalizer(
  deps: RunFinalizerDeps,
  rawInput: unknown,
  allowFakeEngine: boolean,
): Promise<FinalizerOutput> {
  const state = parseStateInput(rawInput);
  const stop = readTaskStop(rawInput);
  const ids = {
    runId: state.runId,
    projectId: state.projectId,
    correlationId: state.correlationId,
  };
  const started = deps.clock.nowMs();
  let run = await loadRun(deps.db, state.runId);
  if (isTerminalStatus(run.status)) {
    // A retry, or a cancel or failure that already decided the run.
    deps.log.info('ALREADY_TERMINAL', { ...ids, status: run.status });
    return { finalization: { status: run.status } };
  }
  const exit = mapExitCode(stop.exitCode);

  // The task stopped before SUMO started simulating (or the run never got that far): there
  // is nothing to verify, so the run fails straight from where it stands (design step 2).
  if (run.status !== 'RUNNING' && run.status !== 'FINALIZING') {
    const failure: Failure =
      exit.category === 'OK'
        ? {
            category: 'SUMO_ERROR',
            code: 'INTERNAL_ERROR',
            message: 'The simulation ended before it started running.',
          }
        : await failureForExit(deps, state, stop.exitCode);
    const early = await measure(deps, stop, run);
    const out = await terminateRun(
      deps,
      run,
      'FAILED',
      { failure, ...(early === undefined ? {} : { measurements: early }) },
      state.correlationId,
    );
    return { finalization: { status: out.kind === 'REJECTED' ? out.stored : 'FAILED' } };
  }

  // 5.1: RUNNING → FINALIZING before any output is read.
  if (run.status === 'RUNNING') {
    const entered = await transition(deps, {
      runId: state.runId,
      from: 'RUNNING',
      to: 'FINALIZING',
      correlationId: state.correlationId,
    });
    if (entered.kind === 'REJECTED') return { finalization: { status: entered.stored } };
    run = entered.run;
  }

  const measurements = await measure(deps, stop, run);
  const withMeasurements = measurements === undefined ? {} : { measurements };

  if (exit.category !== 'OK') {
    const failure = await failureForExit(deps, state, stop.exitCode);
    const out = await transition(deps, {
      runId: state.runId,
      from: 'FINALIZING',
      to: 'FAILED',
      correlationId: state.correlationId,
      set: { failure, ...withMeasurements },
    });
    deps.log.info('RUN_FINALIZED', {
      ...ids,
      status: 'FAILED',
      failureCategory: failure.category,
      durationMs: deps.clock.nowMs() - started,
    });
    return { finalization: { status: out.kind === 'REJECTED' ? out.stored : 'FAILED' } };
  }

  // Exit code 0: verify before believing it (5.3 to 5.8).
  const input = parseJsonDocument(
    {
      safeParse: (v: unknown) => {
        const parsed = RunInputManifestSchema.safeParse(v);
        return parsed.success
          ? { success: true as const, data: parsed.data }
          : { success: false as const };
      },
    },
    'RunInputManifest',
    (await deps.objects.get(state.runInputManifestKey)) ?? new Uint8Array(),
  );
  const reader: ObjectReader = {
    get: async (key) => (await deps.objects.get(key)) ?? null,
    open: async (key) => (await deps.objects.getStream(key)) ?? null,
  };
  const verified = await verifyRunOutputs({
    run,
    input,
    expectedManifestChecksum: run.resultManifestChecksum ?? null,
    reader,
    allowFakeEngine,
  });
  if (!verified.ok) {
    const out = await transition(deps, {
      runId: state.runId,
      from: 'FINALIZING',
      to: 'FAILED',
      correlationId: state.correlationId,
      set: {
        failure: {
          category: 'MANIFEST_INVALID',
          code: 'INTERNAL_ERROR',
          message: `Result check failed: ${verified.check}.`,
        },
        ...withMeasurements,
      },
    });
    deps.log.warn('RUN_OUTPUTS_REJECTED', {
      ...ids,
      failureCategory: 'MANIFEST_INVALID',
      step: verified.check,
    });
    return { finalization: { status: out.kind === 'REJECTED' ? out.stored : 'FAILED' } };
  }
  // 5.9: the pointers and the status in one conditional write that requires FINALIZING.
  const succeeded = await transition(deps, {
    runId: state.runId,
    from: 'FINALIZING',
    to: 'SUCCEEDED',
    correlationId: state.correlationId,
    set: {
      resultManifestS3Key: runResultManifestKey({ projectId: run.projectId, runId: run.runId }),
      runFingerprint: verified.fingerprint,
      ...withMeasurements,
    },
  });
  deps.log.info('RUN_FINALIZED', {
    ...ids,
    status: succeeded.kind === 'REJECTED' ? succeeded.stored : 'SUCCEEDED',
    durationMs: deps.clock.nowMs() - started,
  });
  return {
    finalization: { status: succeeded.kind === 'REJECTED' ? succeeded.stored : 'SUCCEEDED' },
  };
}

/** Lambda entry point (`run-finalizer`). The fake-engine switch is the literal `false` (16.4). */
export const handler = (event: unknown): Promise<FinalizerOutput> =>
  runFinalizer(runFinalizerDeps(), event, false);
