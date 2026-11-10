// `POST /runs` (design "POST /runs", steps 1 to 11; Requirements 1, 7, 15, 18). The order is
// fixed: pipeline (including `run.create`) before the idempotency lookup and the limits,
// the run-input object before the transaction, the transaction before the execution start.
import {
  DEFAULT_RUN_DURATION_SECONDS,
  DEFAULT_RUN_SEED,
  parseContract,
  runInputKey,
  type Run,
} from '@simtj/contracts';
import {
  admissionError,
  decideAdmission,
  readAdmissionReads,
  StoredContractError,
} from '../api/admission.js';
import { authenticate, authorizeProject } from '../api/authz.js';
import type { RunApiDeps } from '../api/deps.js';
import {
  jsonResponse,
  parseBody,
  readIdempotencyKey,
  type ApiEvent,
  type HttpResult,
} from '../api/http.js';
import { bodyHash, lookupIdempotency } from '../api/idempotency.js';
import { buildRunInputManifest, outputPrefixOf, RUNTIME_MARGIN_SECONDS } from '../api/run-input.js';
import { respond, type RequestContext } from '../api/respond.js';
import { runApiDeps } from '../runtime.js';
import { MESSAGES, SimulationError } from '../errors/safe-error.js';
import { transition } from '../lifecycle/transition.js';
import {
  buildActiveRunsIncrement,
  buildDayCounterIncrement,
  buildIdempotencyRecord,
  buildRunItem,
  epochSeconds,
  runFromItem,
  runKey,
} from '../store/items.js';

const ROUTE_KEY = 'POST /runs';
const RUN_INPUT_NAME = 'run-input.json';

const unavailable = (): SimulationError =>
  new SimulationError('SERVICE_UNAVAILABLE', 'UNAVAILABLE');

async function readRun(deps: RunApiDeps, runId: string): Promise<Run> {
  const item = await deps.db.getItem(runKey(runId), { consistent: true });
  if (item === undefined) throw new SimulationError('INTERNAL_ERROR', 'INTERNAL');
  return runFromItem(item);
}

export async function runCreate(deps: RunApiDeps, event: ApiEvent): Promise<HttpResult> {
  return respond(deps.log, event, ROUTE_KEY, (ctx) => createRun(deps, ctx));
}

async function createRun(deps: RunApiDeps, ctx: RequestContext): Promise<HttpResult> {
  const started = deps.clock.nowMs();
  const { event, correlationId, requestId } = ctx;
  const args = { endpoint: 'POST /runs' as const, routeKey: ROUTE_KEY, requestId, correlationId };

  // Steps 1 to 6: caller, header and body checks, project visibility, `run.create`.
  const caller = authenticate(deps.log, args, event.requestContext?.authorizer?.jwt?.claims);
  const idempotencyKey = readIdempotencyKey(event.headers);
  const body = parseBody(event, 'CreateRunRequest');
  await authorizeProject(deps.db, deps.log, {
    ...args,
    caller,
    projectId: body.projectId,
    isRunCreator: false,
  });

  // Step 7: idempotency lookup.
  const hash = bodyHash(body);
  const lookup = (): ReturnType<typeof lookupIdempotency> =>
    lookupIdempotency(deps.db, {
      sub: caller.sub,
      idempotencyKey,
      bodyHash: hash,
      nowIso: deps.clock.nowIso(),
    });
  const replayOrConflict = async (
    found: Awaited<ReturnType<typeof lookupIdempotency>>,
  ): Promise<HttpResult | undefined> => {
    if (found.kind === 'CONFLICT') {
      throw new SimulationError('IDEMPOTENCY_CONFLICT', 'IDEMPOTENCY_CONFLICT');
    }
    if (found.kind === 'REPLAY') {
      deps.log.info('RUN_CREATE_REPLAYED', { requestId, correlationId, runId: found.runId });
      return jsonResponse(200, await readRun(deps, found.runId), correlationId);
    }
    return undefined;
  };
  const replay = await replayOrConflict(await lookup());
  if (replay !== undefined) return replay;

  // Step 8: limits and the Fallback_Flag.
  const { limits, fallbackMode } = await deps.limits.get();
  if (fallbackMode === 'precomputed') {
    throw new SimulationError('SERVICE_UNAVAILABLE', 'PRECOMPUTED_PAUSED');
  }

  // Step 9: admission.
  const reads = await readAdmissionReads(deps, body);
  const durationSeconds = body.durationSeconds ?? DEFAULT_RUN_DURATION_SECONDS;
  const decision = decideAdmission({
    request: body,
    project: { exists: true },
    scenario: reads.scenario,
    version: reads.version,
    studyArea: reads.studyArea,
    demand: reads.demand,
    durationSeconds,
    limits,
  });
  if (!decision.ok) throw admissionError(decision);
  const { version, network, demandSource } = reads;
  if (
    version === null ||
    network === null ||
    reads.demand.manifest === null ||
    demandSource === null
  ) {
    throw new StoredContractError('RunInputManifest');
  }

  // Step 10: the run and its input manifest.
  const runId = `run-${deps.ids.ulid().toLowerCase()}`;
  const createdAt = deps.clock.nowIso();
  const parsedRun = parseContract('Run', {
    schemaVersion: '1.0.0',
    runId,
    projectId: body.projectId,
    scenarioId: body.scenarioId,
    scenarioVersionId: body.scenarioVersionId,
    networkRevisionId: version.networkRevisionId,
    demandRevisionId: version.demandRevisionId,
    seed: body.seed ?? DEFAULT_RUN_SEED,
    durationSeconds,
    status: 'CREATED',
    idempotencyKey,
    correlationId,
    createdBy: caller.sub,
    createdAt,
    updatedAt: createdAt,
  });
  if (!parsedRun.ok) throw new StoredContractError('Run');
  const run = parsedRun.value;
  const manifest = buildRunInputManifest({
    run,
    version,
    network,
    demand: { manifest: reads.demand.manifest, ...demandSource },
    runTaskTimeoutSeconds: limits.runTaskTimeoutSeconds,
    maxUnroutableFraction: limits.maxUnroutableFraction,
    telemetry: body.telemetry ?? false,
  });
  const inputKey = runInputKey({ projectId: run.projectId, runId, name: RUN_INPUT_NAME });
  try {
    const stored = await deps.objects.putIfAbsent(
      inputKey,
      new TextEncoder().encode(JSON.stringify(manifest)),
      'application/json',
      { 'correlation-id': correlationId },
    );
    // A fresh run ID cannot collide; a stored key means something else wrote under it.
    if (!stored) throw new SimulationError('INTERNAL_ERROR', 'INTERNAL');
  } catch (error) {
    if (error instanceof SimulationError) throw error;
    throw unavailable();
  }

  // Step 11: one transaction for the run, the record, both counters and the project check.
  const nowEpoch = epochSeconds(createdAt);
  let outcome: Awaited<ReturnType<RunApiDeps['db']['transactWrite']>>;
  try {
    outcome = await deps.db.transactWrite([
      { kind: 'put', item: buildRunItem(run), ifNotExists: true },
      {
        kind: 'put',
        item: buildIdempotencyRecord({
          sub: caller.sub,
          idempotencyKey,
          bodyHash: hash,
          runId,
          projectId: run.projectId,
          createdAt,
        }),
        ifExpiredBefore: nowEpoch,
      },
      { kind: 'update', update: buildActiveRunsIncrement(limits.maxConcurrentRuns) },
      {
        kind: 'update',
        update: buildDayCounterIncrement(caller.sub, createdAt, limits.maxRunsPerUserPerDay),
      },
      {
        kind: 'check',
        key: { PK: `PROJECT#${run.projectId}`, SK: 'META' },
        ifEquals: {},
        unlessEquals: { deleting: true },
      },
    ]);
  } catch {
    // The outcome is unknown (the transaction may have committed): keep the input object.
    throw unavailable();
  }
  if (!outcome.ok) {
    await deleteInputObject(deps, inputKey, { requestId, correlationId, runId });
    // Write order: 0 run, 1 idempotency record, 2 active counter, 3 day counter, 4 project.
    const [, recordFailed, activeFailed, dayFailed, projectFailed] = outcome.reasons.map(
      (r) => r === 'CONDITION_FAILED',
    );
    if (recordFailed === true) {
      const winner = await replayOrConflict(await lookup());
      if (winner !== undefined) return winner;
      throw unavailable();
    }
    if (projectFailed === true) throw new SimulationError('NOT_FOUND', 'NOT_FOUND');
    if (activeFailed === true) throw new SimulationError('RATE_LIMITED', 'RATE_LIMITED_ACTIVE');
    if (dayFailed === true) throw new SimulationError('RATE_LIMITED', 'RATE_LIMITED_DAILY');
    throw unavailable();
  }

  // Step 12: start the execution; a start failure fails the run (Requirement 1.10).
  const maxRuntimeSeconds = limits.runTaskTimeoutSeconds - RUNTIME_MARGIN_SECONDS;
  try {
    const started = await deps.sfn.startExecution({
      name: runId,
      input: JSON.stringify({
        runId,
        projectId: run.projectId,
        correlationId,
        runInputManifestKey: inputKey,
        outputPrefix: outputPrefixOf(run),
        maxRuntimeSeconds,
      }),
    });
    await deps.db.updateItem({
      key: runKey(runId),
      set: { executionArn: started.executionArn },
      ifEquals: { executionArn: undefined },
    });
  } catch {
    await transition(
      { db: deps.db, clock: deps.clock, events: deps.events, log: deps.log },
      {
        runId,
        from: 'CREATED',
        to: 'FAILED',
        correlationId,
        set: {
          failure: {
            category: 'INFRASTRUCTURE_ERROR',
            code: 'SERVICE_UNAVAILABLE',
            message: MESSAGES.START_FAILED,
          },
        },
      },
    );
    throw new SimulationError('SERVICE_UNAVAILABLE', 'START_FAILED');
  }

  deps.metrics.count('RunsCreated');
  deps.log.info('RUN_CREATED', {
    requestId,
    correlationId,
    projectId: run.projectId,
    scenarioVersionId: run.scenarioVersionId,
    runId,
    durationMs: deps.clock.nowMs() - started,
  });
  return jsonResponse(202, await readRun(deps, runId), correlationId);
}

async function deleteInputObject(
  deps: RunApiDeps,
  key: string,
  ids: { requestId: string; correlationId: string; runId: string },
): Promise<void> {
  try {
    await deps.objects.delete(key);
  } catch {
    // The object stays unreferenced under `inputs/`, outside every reader's path.
    deps.log.warn('RUN_INPUT_DELETE_FAILED', { ...ids, failureCategory: 'S3_DELETE' });
  }
}

/** Lambda entry point (`run-create`). */
export const handler = (event: ApiEvent): Promise<HttpResult> => runCreate(runApiDeps(), event);
