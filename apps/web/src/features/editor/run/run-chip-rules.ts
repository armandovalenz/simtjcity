// Pure rules of the latest-run chip in the editor top bar: which run is the newest, how its status
// groups, and where the links go. No React, no I/O.
import type { Run } from '@simtj/contracts';
import { liveRunPath } from './simulate-rules';
export type RunChipStatus = Run['status'];
export const IN_PROGRESS_STATUSES: readonly RunChipStatus[] = [
  'CREATED',
  'VALIDATING',
  'QUEUED',
  'PREPARING',
  'RUNNING',
  'FINALIZING',
];
export type RunChipPhase = 'inProgress' | 'succeeded' | 'failed';
export interface RunChipRun {
  readonly runId: string;
  readonly status: RunChipStatus;
  readonly createdAt: string;
}
export function runChipPhase(status: RunChipStatus): RunChipPhase {
  if (status === 'SUCCEEDED') return 'succeeded';
  if (status === 'FAILED' || status === 'CANCELLED') return 'failed';
  return 'inProgress';
}
/** The newest run by `createdAt` (ties broken by `runId`), or `null`. */
export function newestRun(runs: readonly RunChipRun[]): RunChipRun | null {
  let best: RunChipRun | null = null;
  for (const run of runs) {
    if (
      best === null ||
      run.createdAt > best.createdAt ||
      (run.createdAt === best.createdAt && run.runId > best.runId)
    ) {
      best = run;
    }
  }
  return best;
}
/**
 * The run the chip shows. A run started in this session that the list read has not returned yet
 * is shown as CREATED, so the link appears at once.
 */
export function chipRun(
  listed: readonly RunChipRun[],
  startedRunId: string | null,
): RunChipRun | null {
  const newest = newestRun(listed);
  if (startedRunId === null || listed.some((r) => r.runId === startedRunId)) return newest;
  const started: RunChipRun = { runId: startedRunId, status: 'CREATED', createdAt: '' };
  // A started-but-unlisted run is the user's latest action: it wins over listed runs.
  return started;
}
export function replayPath(projectId: string, runId: string, view: '2d' | '3d'): string {
  return `/projects/${encodeURIComponent(projectId)}/playback?runId=${encodeURIComponent(runId)}&view=${view}`;
}
export { liveRunPath };
// Runs started from this editor in this browser session, per scenario. Module state survives the
// editor unmounting while the user watches progress, so the link is back at once on return.
const started = new Map<string, string>();
export function rememberStartedRun(scenarioId: string, runId: string): void {
  started.set(scenarioId, runId);
}
export function startedRunFor(scenarioId: string): string | null {
  return started.get(scenarioId) ?? null;
}
export function forgetStartedRuns(): void {
  started.clear();
}
