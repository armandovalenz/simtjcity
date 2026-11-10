// The Step Functions state input shared by the lifecycle handlers (design "Lifecycle_Handlers"):
// `{ runId, projectId, correlationId, runInputManifestKey, outputPrefix, maxRuntimeSeconds }`
// plus the step's result path. A malformed input is a defect of the state machine, so it
// throws; Step Functions routes the error to the Failure_Handler.
import { ID_PATTERNS, UuidSchema, runInputKey, runResultManifestKey } from '@simtj/contracts';

export interface StateInput {
  readonly runId: string;
  readonly projectId: string;
  readonly correlationId: string;
  readonly runInputManifestKey: string;
  readonly outputPrefix: string;
  readonly maxRuntimeSeconds: number;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Thrown for a state input that does not have the documented shape. */
export class StateInputError extends Error {
  override readonly name = 'StateInputError';
  constructor() {
    super('the state input is not valid');
  }
}

/** The run-input document name written by `run-create`. */
export const RUN_INPUT_NAME = 'run-input.json';

export function parseStateInput(raw: unknown): StateInput {
  if (!isRecord(raw)) throw new StateInputError();
  const { runId, projectId, correlationId, runInputManifestKey, outputPrefix, maxRuntimeSeconds } =
    raw;
  if (
    typeof runId !== 'string' ||
    !ID_PATTERNS.run.test(runId) ||
    typeof projectId !== 'string' ||
    !ID_PATTERNS.prj.test(projectId) ||
    !UuidSchema.safeParse(correlationId).success ||
    typeof correlationId !== 'string' ||
    typeof maxRuntimeSeconds !== 'number' ||
    !Number.isInteger(maxRuntimeSeconds) ||
    maxRuntimeSeconds < 1
  ) {
    throw new StateInputError();
  }
  // The keys are derived data: they must be exactly what the Key_Builder produces, so a
  // handler never reads or trusts a caller-chosen path.
  const expectedInput = runInputKey({ projectId, runId, name: RUN_INPUT_NAME });
  const manifestKey = runResultManifestKey({ projectId, runId });
  const expectedPrefix = manifestKey.slice(0, manifestKey.length - 'manifest.json'.length);
  if (runInputManifestKey !== expectedInput || outputPrefix !== expectedPrefix) {
    throw new StateInputError();
  }
  return { runId, projectId, correlationId, runInputManifestKey, outputPrefix, maxRuntimeSeconds };
}
