// `GET /runs/{runId}`, `GET /runs/{runId}/results` and `GET /scenarios/{scenarioId}/runs`
// (design "GET /runs…"; Requirements 8.6, 14, 18.10 to 18.13). Status is read from the Run
// item only, never from Step Functions, ECS or MQTT.
import {
  ID_PATTERNS,
  PageQuerySchema,
  RunResultsViewSchema,
  ResultManifestSchema,
  RunSchema,
  pageResponseSchema,
  runResultManifestKey,
  sha256Hex,
  type Run,
} from '@simtj/contracts';
import { StoredContractError, parseJsonDocument } from '../api/admission.js';
import { authenticate, authorizeProject } from '../api/authz.js';
import { decodeCursor, encodeCursor } from '../api/cursor.js';
import type { RunApiDeps } from '../api/deps.js';
import { jsonResponse, type ApiEvent, type HttpResult } from '../api/http.js';
import { presignableKeys } from '../api/presign.js';
import { respond, type RequestContext } from '../api/respond.js';
import { outputPrefixOf } from '../api/run-input.js';
import { runApiDeps } from '../runtime.js';
import { SimulationError } from '../errors/safe-error.js';
import { runFromItem, runKey } from '../store/items.js';

export const RESULT_URL_EXPIRY_SECONDS = 900;
export const RUN_LIST_PAGE_SIZE = 50;

const pathError = (name: string): SimulationError =>
  new SimulationError('VALIDATION_ERROR', 'VALIDATION', [
    {
      path: `/pathParameters/${name}`,
      code: 'INVALID_FORMAT',
      message: 'This value is not valid.',
    },
  ]);

async function loadRun(deps: RunApiDeps, event: ApiEvent): Promise<Run> {
  const runId = event.pathParameters?.['runId'];
  if (runId === undefined || !ID_PATTERNS.run.test(runId)) throw pathError('runId');
  const item = await deps.db.getItem(runKey(runId), { consistent: true });
  // A missing run and a run in an invisible project answer alike (18.13).
  if (item === undefined) throw new SimulationError('NOT_FOUND', 'NOT_FOUND');
  return runFromItem(item);
}

async function getRun(deps: RunApiDeps, ctx: RequestContext): Promise<HttpResult> {
  const { event, correlationId, requestId, routeKey } = ctx;
  const args = { endpoint: 'GET /runs/{runId}' as const, routeKey, requestId, correlationId };
  const caller = authenticate(deps.log, args, event.requestContext?.authorizer?.jwt?.claims);
  const run = await loadRun(deps, event);
  await authorizeProject(deps.db, deps.log, {
    ...args,
    caller,
    projectId: run.projectId,
    isRunCreator: run.createdBy === caller.sub,
  });
  return jsonResponse(200, run, correlationId);
}

async function getResults(deps: RunApiDeps, ctx: RequestContext): Promise<HttpResult> {
  const { event, correlationId, requestId, routeKey } = ctx;
  const args = {
    endpoint: 'GET /runs/{runId}/results' as const,
    routeKey,
    requestId,
    correlationId,
  };
  const caller = authenticate(deps.log, args, event.requestContext?.authorizer?.jwt?.claims);
  const run = await loadRun(deps, event);
  await authorizeProject(deps.db, deps.log, {
    ...args,
    caller,
    projectId: run.projectId,
    isRunCreator: run.createdBy === caller.sub,
  });
  if (run.status !== 'SUCCEEDED') {
    throw new SimulationError('VALIDATION_ERROR', 'RUN_NOT_SUCCEEDED', undefined, {
      status: run.status,
      http: 409,
    });
  }
  // A succeeded run holds its manifest key and checksum; anything else is a stored defect.
  const manifestKey = runResultManifestKey(run);
  if (run.resultManifestS3Key !== manifestKey || run.resultManifestChecksum === undefined) {
    throw new StoredContractError('Run');
  }
  const bytes = await deps.objects.get(manifestKey);
  if (bytes === undefined || `sha256:${sha256Hex(bytes)}` !== run.resultManifestChecksum) {
    throw new StoredContractError('ResultManifest');
  }
  const manifest = parseJsonDocument(ResultManifestSchema, 'ResultManifest', bytes);
  const urls = await Promise.all(
    presignableKeys(manifest, outputPrefixOf(run)).map(async (s3Key) => ({
      s3Key,
      ...(await deps.objects.presignGet(s3Key, RESULT_URL_EXPIRY_SECONDS)),
    })),
  );
  const view = RunResultsViewSchema.safeParse({ run, manifest, urls });
  if (!view.success) throw new StoredContractError('RunResultsView');
  return jsonResponse(200, view.data, correlationId);
}

async function listRuns(deps: RunApiDeps, ctx: RequestContext): Promise<HttpResult> {
  const { event, correlationId, requestId, routeKey } = ctx;
  const args = {
    endpoint: 'GET /scenarios/{scenarioId}/runs' as const,
    routeKey,
    requestId,
    correlationId,
  };
  const caller = authenticate(deps.log, args, event.requestContext?.authorizer?.jwt?.claims);
  const scenarioId = event.pathParameters?.['scenarioId'];
  if (scenarioId === undefined || !ID_PATTERNS.scn.test(scenarioId)) throw pathError('scenarioId');

  const rawLimit = event.queryStringParameters?.['limit'];
  const rawCursor = event.queryStringParameters?.['cursor'];
  const query = PageQuerySchema.safeParse({
    ...(rawLimit === undefined ? {} : { limit: Number(rawLimit) }),
    ...(rawCursor === undefined ? {} : { cursor: rawCursor }),
  });
  if (!query.success) {
    throw new SimulationError('VALIDATION_ERROR', 'VALIDATION', [
      {
        path: '/queryStringParameters',
        code: 'INVALID_FORMAT',
        message: 'This value is not valid.',
      },
    ]);
  }
  const dbCursor =
    query.data.cursor === undefined
      ? undefined
      : decodeCursor(deps.cursorSecret, scenarioId, query.data.cursor);
  if (dbCursor === null) {
    throw new SimulationError('VALIDATION_ERROR', 'VALIDATION', [
      {
        path: '/queryStringParameters/cursor',
        code: 'INVALID_FORMAT',
        message: 'This value is not valid.',
      },
    ]);
  }

  // Resolve the project from the scenario's versions (every scenario has `v000001`).
  const versions = await deps.db.query({ pk: `SCENARIO#${scenarioId}`, limit: 1 });
  const projectId = versions.items[0]?.['projectId'];
  if (typeof projectId !== 'string' || !ID_PATTERNS.prj.test(projectId)) {
    throw new SimulationError('NOT_FOUND', 'NOT_FOUND');
  }
  await authorizeProject(deps.db, deps.log, {
    ...args,
    caller,
    projectId,
    isRunCreator: false,
  });

  const limit = Math.min(query.data.limit ?? RUN_LIST_PAGE_SIZE, RUN_LIST_PAGE_SIZE);
  const page = await deps.db.query({
    index: 'GSI1',
    pk: `SCENARIO#${scenarioId}`,
    forward: false,
    limit,
    ...(dbCursor === undefined ? {} : { cursor: dbCursor }),
  });
  const items = page.items.map(runFromItem).filter((run) => run.projectId === projectId);
  const body = {
    items,
    nextCursor:
      page.cursor === undefined ? null : encodeCursor(deps.cursorSecret, scenarioId, page.cursor),
  };
  const checked = pageResponseSchema(RunSchema).safeParse(body);
  if (!checked.success) throw new StoredContractError('RunList');
  return jsonResponse(200, checked.data, correlationId);
}

export function runRead(deps: RunApiDeps, event: ApiEvent): Promise<HttpResult> {
  const routeKey = event.routeKey ?? 'GET /runs/{runId}';
  const route =
    routeKey === 'GET /runs/{runId}/results'
      ? getResults
      : routeKey === 'GET /scenarios/{scenarioId}/runs'
        ? listRuns
        : getRun;
  return respond(deps.log, event, routeKey, (ctx) => route(deps, ctx));
}

/** Lambda entry point (`run-read`). */
export const handler = (event: ApiEvent): Promise<HttpResult> => runRead(runApiDeps(), event);
