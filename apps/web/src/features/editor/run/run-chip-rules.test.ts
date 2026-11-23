import { describe, expect, it } from 'vitest';
import {
  IN_PROGRESS_STATUSES,
  chipRun,
  newestRun,
  replayPath,
  runChipPhase,
  type RunChipRun,
} from './run-chip-rules';
const run = (runId: string, createdAt: string, status: RunChipRun['status']): RunChipRun => ({
  runId,
  createdAt,
  status,
});
describe('Feature: 2d-editor latest-run chip rules', () => {
  it('groups every status into one phase', () => {
    for (const s of IN_PROGRESS_STATUSES) expect(runChipPhase(s)).toBe('inProgress');
    expect(runChipPhase('SUCCEEDED')).toBe('succeeded');
    expect(runChipPhase('FAILED')).toBe('failed');
    expect(runChipPhase('CANCELLED')).toBe('failed');
  });
  it('takes the newest run whatever the list order', () => {
    const a = run('run-a', '2026-01-01T00:00:00Z', 'SUCCEEDED');
    const b = run('run-b', '2026-01-02T00:00:00Z', 'RUNNING');
    expect(newestRun([a, b])).toBe(b);
    expect(newestRun([b, a])).toBe(b);
    expect(newestRun([])).toBeNull();
  });
  it('shows a started run the list has not returned as CREATED', () => {
    const a = run('run-a', '2026-01-01T00:00:00Z', 'SUCCEEDED');
    expect(chipRun([a], 'run-new')).toMatchObject({ runId: 'run-new', status: 'CREATED' });
    expect(chipRun([a], 'run-a')).toBe(a);
    expect(chipRun([], null)).toBeNull();
  });
  it('builds the replay path with the view', () => {
    expect(replayPath('prj-1', 'run-1', '3d')).toBe('/projects/prj-1/playback?runId=run-1&view=3d');
  });
});
