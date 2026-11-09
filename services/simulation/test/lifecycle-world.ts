// In-memory world for the Lifecycle_Handlers: the memory ports (labelled fakes), a recording
// publisher and logger, and helpers that put a Run (and the active-run counter) in a status.
import { runInputKey, type Run } from '@simtj/contracts';
import { CallLog } from '../src/adapters/memory/call-log.js';
import { TestClock } from '../src/adapters/memory/clock.js';
import { MemoryDb } from '../src/adapters/memory/db.js';
import { MemoryEcs } from '../src/adapters/memory/ecs.js';
import { MemoryMetrics } from '../src/adapters/memory/metrics.js';
import { MemoryObjectStore } from '../src/adapters/memory/object-store.js';
import { RecordingDb } from '../src/adapters/memory/recording-db.js';
import type { Prices } from '../src/api/limits.js';
import type { Db } from '../src/ports/db.js';
import { activeRunsKey, buildRunItem } from '../src/store/items.js';
import { RecordingLogger, RecordingPublisher } from './fakes.js';

export interface LifeWorld {
  readonly db: Db;
  readonly callLog: CallLog;
  readonly clock: TestClock;
  readonly objects: MemoryObjectStore;
  readonly log: RecordingLogger;
  readonly events: RecordingPublisher;
  readonly metrics: MemoryMetrics;
  readonly ecs: MemoryEcs;
  /** Mutable: tests set it to make the price read fail or return nothing. */
  prices: { getPrices(): Promise<Prices> };
}

export const TEST_PRICES: Prices = {
  fargateArm64VcpuHourUsd: '0.03238',
  fargateArm64GbHourUsd: '0.00356',
};

export function makeLifeWorld(db: Db = new MemoryDb()): LifeWorld {
  const callLog = new CallLog();
  const clock = new TestClock();
  return {
    db: new RecordingDb(db, callLog),
    callLog,
    clock,
    objects: new MemoryObjectStore(clock, callLog),
    log: new RecordingLogger(),
    events: new RecordingPublisher(),
    metrics: new MemoryMetrics(),
    ecs: new MemoryEcs(callLog),
    prices: { getPrices: () => Promise.resolve(TEST_PRICES) },
  };
}

export function transitionDeps(w: LifeWorld) {
  return { db: w.db, clock: w.clock, events: w.events, log: w.log };
}

/** Stores `run` and an active-run counter that already counts it. */
export async function seedRun(w: LifeWorld, run: Run, activeRuns = 1): Promise<void> {
  await w.db.putItem(buildRunItem(run));
  await w.db.putItem({ ...activeRunsKey(), activeRuns });
}

/** The Step Functions state input for `run`, plus the given step result paths. */
export function stateInputFor(
  run: Pick<Run, 'runId' | 'projectId' | 'correlationId'>,
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  const prefix = `projects/${run.projectId}/runs/${run.runId}/outputs/`;
  return {
    runId: run.runId,
    projectId: run.projectId,
    correlationId: run.correlationId,
    runInputManifestKey: runInputKey({
      projectId: run.projectId,
      runId: run.runId,
      name: 'run-input.json',
    }),
    outputPrefix: prefix,
    maxRuntimeSeconds: 3000,
    ...extra,
  };
}

/** A `$.task` result as the state machine's ResultSelector produces it. */
export function taskStop(
  overrides: Partial<{
    exitCode: number | null;
    startedAt: string;
    stoppedAt: string;
    cpu: number;
    memory: number;
  }> = {},
): Record<string, unknown> {
  return {
    exitCode: 0,
    startedAt: '2026-01-01T00:00:10.000Z',
    stoppedAt: '2026-01-01T00:10:10.000Z',
    stoppedReason: 'Essential container in task exited',
    taskArn: 'arn:aws:ecs:us-west-2:123456789012:task/simtj/abc123',
    cpu: 1024,
    memory: 4096,
    ...overrides,
  };
}
