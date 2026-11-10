// `run-validator` (design "Lifecycle_Handlers"; Requirement 9). Moves a run
// `CREATED → VALIDATING`, checks the patch set against the network revision before any
// compute is spent, then `VALIDATING → QUEUED` or `VALIDATING → FAILED`. Idempotent under
// retry (6.3): the transitions are conditional and everything else is a read.
import {
  ERROR_CODES,
  NetworkIdIndexSchema,
  ScenarioVersionSchema,
  checkVersionMatchesPatchSet,
  networkIdIndexKey,
  parseContract,
  parseKey,
  sha256Hex,
  type ErrorCode,
  type NetworkIdIndex,
  type PatchSet,
  type RunInputManifest,
  type RunStatus,
  type ScenarioVersion,
} from '@simtj/contracts';
import { RoadsFeatureCollectionSchema, type RoadsFeatureCollection } from '@simtj/geospatial';
import { StoredContractError, contractBody, parseJsonDocument } from '../api/admission.js';
import { runValidatorDeps } from '../runtime.js';
import { sanitizeFailureMessage } from '../errors/safe-error.js';
import { parseStateInput, type StateInput } from '../lifecycle/state-input.js';
import { transition, type TransitionDeps } from '../lifecycle/transition.js';
import type { ObjectStore } from '../ports/object-store.js';
import type { PatchValidationIssue, PatchValidator } from '../ports/patch-validator.js';

export interface RunValidatorDeps extends TransitionDeps {
  readonly objects: ObjectStore;
  readonly validator: PatchValidator;
}

/** What the `Choice` state reads: `QUEUED` continues to the task, anything else ends. */
export interface ValidatorOutput {
  readonly validation: { readonly status: RunStatus };
}

interface Rejection {
  readonly code: ErrorCode;
  readonly message: string;
}

const SAFE_ID = /^[A-Za-z0-9_.:#@-]{1,64}$/;
const MAX_NAMED_IDS = 5;
const isErrorCode = (code: string): code is ErrorCode =>
  (ERROR_CODES as readonly string[]).includes(code);

/** Issue codes of `ERROR_CODES` pass through; editor-only codes become VALIDATION_ERROR (9.4). */
export function rejectionFor(
  code: string,
  opId?: string,
  affectedIds: readonly string[] = [],
): Rejection {
  const named = affectedIds.filter((id) => SAFE_ID.test(id)).slice(0, MAX_NAMED_IDS);
  const at = opId === undefined ? '' : ` Operation ${opId}.`;
  const ids = named.length === 0 ? '' : ` Affected: ${named.join(', ')}.`;
  return {
    code: isErrorCode(code) ? code : 'VALIDATION_ERROR',
    message: sanitizeFailureMessage(`Patch set check failed: ${code}.${at}${ids}`),
  };
}

function firstError(issues: readonly PatchValidationIssue[]): PatchValidationIssue | undefined {
  return issues.find((issue) => issue.severity === 'ERROR');
}

async function readDocument(
  objects: ObjectStore,
  key: string,
  contract: string,
): Promise<Uint8Array> {
  const bytes = await objects.get(key);
  if (bytes === undefined) throw new StoredContractError(contract);
  return bytes;
}

/** Steps 2 to 5 of the design. Returns the first rejection, or `undefined` when all pass. */
async function checkPatchSet(
  deps: RunValidatorDeps,
  state: StateInput,
  input: RunInputManifest,
  version: ScenarioVersion,
): Promise<Rejection | undefined> {
  const patchArtifact = input.artifacts.find((artifact) => artifact.role === 'patchSet');
  const roadsArtifact = input.artifacts.find((artifact) => artifact.role === 'roads');
  if (patchArtifact === undefined || roadsArtifact === undefined) {
    throw new StoredContractError('RunInputManifest');
  }
  // 9.2: the bytes must be the ones the version committed to.
  const patchBytes = await deps.objects.get(patchArtifact.s3Key);
  if (
    patchBytes === undefined ||
    `sha256:${sha256Hex(patchBytes)}` !== version.interventionsChecksum
  ) {
    return rejectionFor('PATCH_SET_MISMATCH');
  }
  let json: unknown;
  try {
    json = JSON.parse(new TextDecoder().decode(patchBytes));
  } catch {
    return rejectionFor('VALIDATION_ERROR');
  }
  const parsedPatch = parseContract('PatchSet', json);
  if (!parsedPatch.ok) return rejectionFor(parsedPatch.issues.code);
  const patchSet: PatchSet = parsedPatch.value;
  // 9.3: version and patch set describe the same network and operation count.
  const mismatch = checkVersionMatchesPatchSet(version, patchSet)[0];
  if (mismatch !== undefined) return rejectionFor(mismatch.code);
  // The network context comes from the id index and the roads document of the revision.
  const parsedKey = parseKey(roadsArtifact.s3Key);
  const areaId = parsedKey?.args['areaId'];
  if (areaId === undefined) throw new StoredContractError('RunInputManifest');
  const indexBytes = await readDocument(
    deps.objects,
    networkIdIndexKey({
      projectId: state.projectId,
      areaId,
      networkRevisionId: input.networkRevisionId,
    }),
    'NetworkIdIndex',
  );
  const index: NetworkIdIndex = parseJsonDocument(
    NetworkIdIndexSchema,
    'NetworkIdIndex',
    indexBytes,
  );
  const roads: RoadsFeatureCollection = parseJsonDocument(
    RoadsFeatureCollectionSchema,
    'RoadsFeatureCollection',
    await readDocument(deps.objects, roadsArtifact.s3Key, 'RoadsFeatureCollection'),
  );
  const outcome = deps.validator.validate({ patchSet, index, roads });
  if (outcome.kind === 'CONTEXT_INVALID') throw new StoredContractError('NetworkContext');
  const issue = firstError(outcome.issues);
  return issue === undefined ? undefined : rejectionFor(issue.code, issue.opId, issue.affectedIds);
}

export async function runValidator(
  deps: RunValidatorDeps,
  rawInput: unknown,
): Promise<ValidatorOutput> {
  const state = parseStateInput(rawInput);
  const started = deps.clock.nowMs();
  const step = { runId: state.runId, correlationId: state.correlationId };

  // 1. CREATED → VALIDATING. A stored status the transition cannot reach decides the Choice:
  // a terminal run ends the execution, a run already QUEUED continues.
  const entered = await transition(deps, {
    runId: state.runId,
    from: 'CREATED',
    to: 'VALIDATING',
    correlationId: state.correlationId,
  });
  if (entered.kind === 'REJECTED') return { validation: { status: entered.stored } };
  const run = entered.run;

  // 2. The Run_Input_Manifest and the scenario version it was created from.
  const input = parseJsonDocument(
    { safeParse: (v: unknown) => adaptParse('RunInputManifest', v) },
    'RunInputManifest',
    await readDocument(deps.objects, state.runInputManifestKey, 'RunInputManifest'),
  );
  if (input.runId !== state.runId) throw new StoredContractError('RunInputManifest');
  const versionItem = await deps.db.getItem({
    PK: `SCENARIO#${run.scenarioId}`,
    SK: `VERSION#${run.scenarioVersionId}`,
  });
  const parsedVersion =
    versionItem === undefined
      ? undefined
      : ScenarioVersionSchema.safeParse(contractBody(versionItem));
  if (parsedVersion?.success !== true) throw new StoredContractError('ScenarioVersion');

  // 3. Checks. The first failure ends the run before a task is started (9.4).
  const rejection = await checkPatchSet(deps, state, input, parsedVersion.data);
  if (rejection !== undefined) {
    const failed = await transition(deps, {
      runId: state.runId,
      from: 'VALIDATING',
      to: 'FAILED',
      correlationId: state.correlationId,
      set: {
        failure: {
          category: 'VALIDATION_FAILED',
          code: rejection.code,
          message: rejection.message,
        },
      },
    });
    deps.log.info('RUN_VALIDATION_FAILED', {
      ...step,
      projectId: state.projectId,
      failureCategory: 'VALIDATION_FAILED',
      durationMs: deps.clock.nowMs() - started,
    });
    return { validation: { status: failed.kind === 'REJECTED' ? failed.stored : 'FAILED' } };
  }

  // 4. VALIDATING → QUEUED (9.5).
  const queued = await transition(deps, {
    runId: state.runId,
    from: 'VALIDATING',
    to: 'QUEUED',
    correlationId: state.correlationId,
  });
  deps.log.info('RUN_VALIDATED', {
    ...step,
    projectId: state.projectId,
    durationMs: deps.clock.nowMs() - started,
  });
  return { validation: { status: queued.kind === 'REJECTED' ? queued.stored : 'QUEUED' } };
}

function adaptParse(
  contract: 'RunInputManifest',
  value: unknown,
): { success: true; data: RunInputManifest } | { success: false } {
  const parsed = parseContract(contract, value);
  return parsed.ok ? { success: true, data: parsed.value } : { success: false };
}

/** Lambda entry point (`run-validator`). */
export const handler = async (event: unknown): Promise<ValidatorOutput> =>
  runValidator(await runValidatorDeps(), event);
