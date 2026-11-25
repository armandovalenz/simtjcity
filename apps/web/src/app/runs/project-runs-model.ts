// Project runs list model (pure). There is no project-wide runs endpoint, so the list is built from
// two existing reads: the project's scenarios, and `GET /scenarios/{scenarioId}/runs` for each.
// Work comes in batches (at most SCENARIOS_PER_BATCH scenarios and RUNS_PER_BATCH runs); "Load more"
// asks for the next batch. Nothing here reaches the network on its own: the loaders are injected.
import type { ContractOf, Permission } from '@simtj/contracts';
import type { ApiResult, ClientError } from '../../shared/api/types';
import type { Page } from '../paged-list';

export type Run = ContractOf<'Run'>;
export type Scenario = ContractOf<'Scenario'>;
export type RunStatus = Run['status'];

export const SCENARIOS_PER_BATCH = 50;
export const RUNS_PER_BATCH = 200;
export const RUN_CONCURRENCY = 4;
export const RUN_PAGE_LIMIT = 50;
export const POLL_INTERVAL_MS = 10_000;
export const OVERVIEW_RUNS_SHOWN = 10;

export const IN_PROGRESS_STATUSES: ReadonlySet<RunStatus> = new Set<RunStatus>([
  'CREATED',
  'VALIDATING',
  'QUEUED',
  'PREPARING',
  'RUNNING',
  'FINALIZING',
]);

export function isInProgress(status: RunStatus): boolean {
  return IN_PROGRESS_STATUSES.has(status);
}

// --- Actions ----------------------------------------------------------------------------------

export type RunActionKind = 'watch' | 'replay3d' | 'replay2d' | 'details';

/**
 * Which actions a run row offers. In-progress runs go to the progress screen, succeeded runs to the
 * 3D and 2D replay, failed and cancelled runs to the status page; none of the last two ever gets a
 * replay link. Every action needs `run.replay` (the live and replay routes require it), so a role
 * without it gets none.
 */
export function runActions(status: RunStatus, canReplay: boolean): readonly RunActionKind[] {
  if (!canReplay) return [];
  if (isInProgress(status)) return ['watch'];
  if (status === 'SUCCEEDED') return ['replay3d', 'replay2d'];
  return ['details'];
}

export const REPLAY_PERMISSION: Permission = 'run.replay';

// --- Hrefs ------------------------------------------------------------------------------------

export function replayHref(projectId: string, runId: string, view: '2d' | '3d'): string {
  const query = new URLSearchParams({ runId, view });
  return `/projects/${encodeURIComponent(projectId)}/playback?${query.toString()}`;
}

export function scenarioEditorHref(
  projectId: string,
  scenarioId: string,
  versionId: string,
): string {
  const query = new URLSearchParams({ scenarioId, versionId });
  return `/projects/${encodeURIComponent(projectId)}/editor?${query.toString()}`;
}

/** `run-abcdef123456` becomes `run-abcdef12…`; short ids are kept whole. */
export function shortRunId(runId: string): string {
  return runId.length > 12 ? `${runId.slice(0, 12)}…` : runId;
}

// --- Merge, filter ----------------------------------------------------------------------------

/** Newest first; `runId` breaks ties so the order is stable. A run seen twice keeps the later read. */
export function mergeRuns(existing: readonly Run[], incoming: readonly Run[]): Run[] {
  const byId = new Map<string, Run>();
  for (const run of existing) byId.set(run.runId, run);
  for (const run of incoming) byId.set(run.runId, run);
  return [...byId.values()].sort((a, b) =>
    a.createdAt === b.createdAt
      ? a.runId.localeCompare(b.runId)
      : b.createdAt.localeCompare(a.createdAt),
  );
}

export type StatusFilter = 'all' | 'inProgress' | 'succeeded' | 'failed';
export const STATUS_FILTERS: readonly StatusFilter[] = ['all', 'inProgress', 'succeeded', 'failed'];

export function matchesStatusFilter(status: RunStatus, filter: StatusFilter): boolean {
  switch (filter) {
    case 'all':
      return true;
    case 'inProgress':
      return isInProgress(status);
    case 'succeeded':
      return status === 'SUCCEEDED';
    case 'failed':
      return status === 'FAILED' || status === 'CANCELLED';
  }
}

export function filterRuns(
  runs: readonly Run[],
  filter: { readonly status: StatusFilter; readonly scenarioId: string | null },
): Run[] {
  return runs.filter(
    (r) =>
      matchesStatusFilter(r.status, filter.status) &&
      (filter.scenarioId === null || r.scenarioId === filter.scenarioId),
  );
}

/** Runs worth showing next to a replay picker: running ones and finished ones. */
export function pickerRuns(runs: readonly Run[]): Run[] {
  return runs.filter((r) => isInProgress(r.status) || r.status === 'SUCCEEDED');
}

// --- Polling ----------------------------------------------------------------------------------

/** Scenarios that hold an in-progress run: the only ones the poll reads again. */
export function scenariosToPoll(runs: readonly Run[]): string[] {
  const ids = new Set<string>();
  for (const run of runs) if (isInProgress(run.status)) ids.add(run.scenarioId);
  return [...ids].sort();
}

/** Poll while something is in progress and the tab is visible. */
export function shouldPoll(runs: readonly Run[], tabHidden: boolean): boolean {
  return !tabHidden && scenariosToPoll(runs).length > 0;
}

// --- Loading ----------------------------------------------------------------------------------

export interface RunsLoaders {
  listScenarios: (cursor: string | null, limit: number) => Promise<ApiResult<Page<Scenario>>>;
  listRuns: (
    scenarioId: string,
    cursor: string | null,
    limit: number,
  ) => Promise<ApiResult<Page<Run>>>;
}

/** What is left to read. A scenario in `partial` has more run pages after its cursor. */
export interface LoadCursor {
  readonly scenarioCursor: string | null;
  readonly scenariosDone: boolean;
  readonly queue: readonly Scenario[];
  readonly partial: Readonly<Record<string, string | null>>;
}

export const INITIAL_CURSOR: LoadCursor = {
  scenarioCursor: null,
  scenariosDone: false,
  queue: [],
  partial: {},
};

export function hasMore(cursor: LoadCursor): boolean {
  return !cursor.scenariosDone || cursor.queue.length > 0 || Object.keys(cursor.partial).length > 0;
}

export interface BatchResult {
  readonly scenarios: readonly Scenario[];
  readonly runs: readonly Run[];
  readonly cursor: LoadCursor;
}

export interface BatchLimits {
  readonly scenarios: number;
  readonly runs: number;
  readonly concurrency: number;
}

export const DEFAULT_LIMITS: BatchLimits = {
  scenarios: SCENARIOS_PER_BATCH,
  runs: RUNS_PER_BATCH,
  concurrency: RUN_CONCURRENCY,
};

/** Runs `worker` over `items`, at most `limit` at a time. Results keep the order of `items`. */
export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array<R>(items.length);
  let next = 0;
  const lane = async (): Promise<void> => {
    for (;;) {
      const index = next;
      next += 1;
      if (index >= items.length) return;
      results[index] = await worker(items[index] as T);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, lane));
  return results;
}

type Failure = { readonly ok: false; readonly error: ClientError };

/**
 * Reads the next batch. A failed read fails the batch and the caller keeps the cursor it had, so
 * "Load more" retries the same work. Scenario pages are followed through `nextCursor` until the
 * batch has enough scenarios or the project has no more.
 */
export async function loadBatch(
  loaders: RunsLoaders,
  from: LoadCursor,
  limits: BatchLimits = DEFAULT_LIMITS,
): Promise<{ readonly ok: true; readonly data: BatchResult } | Failure> {
  let queue = [...from.queue];
  let scenarioCursor = from.scenarioCursor;
  let scenariosDone = from.scenariosDone;
  const seen: Scenario[] = [];
  while (queue.length < limits.scenarios && !scenariosDone) {
    const page = await loaders.listScenarios(scenarioCursor, limits.scenarios);
    if (!page.ok) return page;
    queue.push(...page.data.items);
    seen.push(...page.data.items);
    scenarioCursor = page.data.nextCursor;
    scenariosDone = page.data.nextCursor === null;
  }
  const partialEntries = Object.entries(from.partial);
  const fresh = queue.slice(0, limits.scenarios);
  queue = queue.slice(limits.scenarios);
  const work: { scenarioId: string; cursor: string | null }[] = [
    ...partialEntries.map(([scenarioId, cursor]) => ({ scenarioId, cursor })),
    ...fresh.map((s) => ({ scenarioId: s.scenarioId, cursor: null as string | null })),
  ];
  let budget = limits.runs;
  const partial: Record<string, string | null> = {};
  const runs: Run[] = [];
  const failed: { error: Failure | null } = { error: null };
  await mapWithConcurrency(work, limits.concurrency, async (item) => {
    let cursor = item.cursor;
    for (;;) {
      if (failed.error !== null) return;
      if (budget <= 0) {
        partial[item.scenarioId] = cursor;
        return;
      }
      const page = await loaders.listRuns(
        item.scenarioId,
        cursor,
        Math.min(RUN_PAGE_LIMIT, budget),
      );
      if (!page.ok) {
        failed.error = page;
        return;
      }
      runs.push(...page.data.items);
      budget -= page.data.items.length;
      if (page.data.nextCursor === null) return;
      cursor = page.data.nextCursor;
    }
  });
  if (failed.error !== null) return failed.error;
  return {
    ok: true,
    data: {
      scenarios: seen,
      runs: mergeRuns([], runs),
      cursor: { scenarioCursor, scenariosDone, queue, partial },
    },
  };
}

/**
 * Re-reads only the first page of runs of the given scenarios (newest first on the server), enough
 * to see a status change on a recent run. A failure leaves the list as it was.
 */
export async function refreshScenarios(
  loaders: RunsLoaders,
  scenarioIds: readonly string[],
  concurrency: number = RUN_CONCURRENCY,
): Promise<Run[] | null> {
  const pages = await mapWithConcurrency(scenarioIds, concurrency, (id) =>
    loaders.listRuns(id, null, RUN_PAGE_LIMIT),
  );
  const runs: Run[] = [];
  for (const page of pages) {
    if (!page.ok) return null;
    runs.push(...page.data.items);
  }
  return runs;
}
