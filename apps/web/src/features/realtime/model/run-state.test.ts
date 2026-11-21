// @vitest-environment node
import type { Run } from '@simtj/contracts';
import { describe, expect, it } from 'vitest';
import { RunStateSnapshotSchema } from '../../../shared/events/run-state-snapshot';
import { initialDisplayedState, type DisplayedState } from './displayed-state';
import { toRunStateSnapshot, type CoreState } from './run-state';

const baseCore = (displayed: DisplayedState, over: Partial<CoreState> = {}): CoreState => ({
  displayed,
  phase: 'live',
  outcome: null,
  error: null,
  connection: { kind: 'connected' },
  connectedAt: 0,
  ...over,
});

describe('toRunStateSnapshot', () => {
  it('a snapshot with a 200-vehicle sample and 100 warnings passes the shell schema', () => {
    const vehicles = Array.from({ length: 200 }, (_, i) => ({
      vehicleId: `veh${String(i)}`,
      position: [-117.03, 32.52] as [number, number],
      speedMps: 8.5,
      headingDeg: 90,
    }));
    const displayed: DisplayedState = {
      ...initialDisplayedState('run-a', 'prj-a'),
      status: 'RUNNING',
      progressPercent: 40,
      lastEventAt: 10,
      lastEventsSequence: 4_000_100,
      lastTelemetrySequence: 4_000_101,
      latestTelemetry: { simTimeSeconds: 12.5, part: 1, partCount: 1, vehicles },
      warnings: Array.from({ length: 100 }, (_, i) => ({
        sequence: 4_000_000 + i,
        code: 'W',
        message: 'm',
      })),
    };
    const snap = toRunStateSnapshot(baseCore(displayed), 20);
    expect(RunStateSnapshotSchema.safeParse(snap).success).toBe(true);
    expect(snap.displayedState.latestTelemetry?.vehicles).toHaveLength(200);
  });

  it('does not leak the result manifest key, and maps resyncing to connecting', () => {
    const run = {
      runId: 'run-a',
      projectId: 'prj-a',
      status: 'SUCCEEDED',
      resultManifestS3Key: 'projects/prj-a/runs/run-a/secret-manifest.json',
    } as Run;
    const displayed: DisplayedState = {
      ...initialDisplayedState('run-a', 'prj-a'),
      status: 'SUCCEEDED',
      authoritativeRun: run,
    };
    const snap = toRunStateSnapshot(
      baseCore(displayed, {
        phase: 'resyncing',
        outcome: { kind: 'replayReady', projectId: 'prj-a' },
      }),
      0,
    );
    expect(JSON.stringify(snap)).not.toContain('secret-manifest');
    expect(snap.displayedState.phase).toBe('connecting');
    expect(RunStateSnapshotSchema.safeParse(snap).success).toBe(true);
  });

  it('reports stale after 30 s without an applied event while connected', () => {
    const displayed: DisplayedState = {
      ...initialDisplayedState('run-a', 'prj-a'),
      status: 'RUNNING',
      lastEventAt: 1_000,
    };
    expect(toRunStateSnapshot(baseCore(displayed), 30_999).displayedState.stale).toBe(false);
    expect(toRunStateSnapshot(baseCore(displayed), 31_000).displayedState.stale).toBe(true);
    expect(
      toRunStateSnapshot(baseCore(displayed, { connection: { kind: 'offline' } }), 99_000)
        .displayedState.stale,
    ).toBe(false);
  });
});
