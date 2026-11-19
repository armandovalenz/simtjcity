import { describe, expect, it } from 'vitest';
import { evalParameters, runAsl, type AslHooks, type TaskOutcome } from './asl.js';
import type { AslDefinition } from './synth.js';

const def: AslDefinition = {
  StartAt: 'Prep',
  States: {
    Prep: {
      Type: 'Task',
      Resource: 'arn:aws:states:::ecs:runTask.sync',
      Parameters: { Overrides: { Env: [{ Name: 'JOB_ID', 'Value.$': '$.jobId' }] } },
      ResultPath: '$.task',
      Next: 'Trigger',
      Catch: [{ ErrorEquals: ['States.ALL'], ResultPath: '$.error', Next: 'JobFailed' }],
    },
    Trigger: {
      Type: 'Task',
      Resource: 'arn:aws:states:::lambda:invoke',
      Parameters: {
        FunctionName: 'arn:fn:trigger',
        Payload: { 'projectId.$': '$.projectId', 'jobId.$': '$.jobId' },
      },
      ResultPath: null,
      Catch: [{ ErrorEquals: ['States.ALL'], ResultPath: null, Next: 'Done' }],
      Next: 'Done',
    },
    Done: { Type: 'Succeed' },
    JobFailed: {
      Type: 'Task',
      Resource: 'arn:aws:states:::lambda:invoke',
      Parameters: { FunctionName: 'arn:fn:failure', Payload: { 'error.$': '$.error' } },
      Next: 'Failed',
    },
    Failed: { Type: 'Fail' },
  },
};

function hooks(ecs: TaskOutcome, seen: { lambda: unknown[]; ecs: unknown[] }): AslHooks {
  return {
    lambdaInvoke: (arn, payload) => {
      seen.lambda.push([arn, payload]);
      return Promise.resolve({ ok: true, output: { StatusCode: 200 } });
    },
    ecsRunTask: (p) => {
      seen.ecs.push(p);
      return Promise.resolve(ecs);
    },
  };
}

// @req REQ-INTEGRATED-E2E-01
describe('runAsl', () => {
  it('maps Parameters with JSONPath, keeps the input when ResultPath is null, and ends in Succeed', async () => {
    const seen = { lambda: [] as unknown[], ecs: [] as unknown[] };
    const r = await runAsl(
      def,
      { projectId: 'prj-a', jobId: 'area-a' },
      hooks({ ok: true, output: {} }, seen),
    );
    expect(r.status).toBe('SUCCEEDED');
    expect(seen.ecs).toEqual([{ Overrides: { Env: [{ Name: 'JOB_ID', Value: 'area-a' }] } }]);
    expect(seen.lambda).toEqual([['arn:fn:trigger', { projectId: 'prj-a', jobId: 'area-a' }]]);
    expect(r.visits.map((v) => `${v.state}:${v.outcome}`)).toEqual([
      'Prep:OK',
      'Trigger:OK',
      'Done:OK',
    ]);
  });

  it('routes a failed task through Catch to the failure state and ends in Fail', async () => {
    const seen = { lambda: [] as unknown[], ecs: [] as unknown[] };
    const r = await runAsl(
      def,
      { projectId: 'prj-a', jobId: 'area-a' },
      hooks({ ok: false, error: 'States.TaskFailed', cause: 'exit 1' }, seen),
    );
    expect(r.status).toBe('FAILED');
    expect(r.visits.map((v) => `${v.state}:${v.outcome}`)).toEqual([
      'Prep:CAUGHT',
      'JobFailed:OK',
      'Failed:FAILED',
    ]);
    expect(seen.lambda).toEqual([
      ['arn:fn:failure', { error: { Error: 'States.TaskFailed', Cause: 'exit 1' } }],
    ]);
  });

  it('rejects a path that the input does not have instead of passing undefined (a mis-wired payload)', () => {
    expect(() => evalParameters({ 'jobId.$': '$.jobId' }, { projectId: 'prj-a' })).toThrow(
      'E2E_ASL_PATH_NOT_FOUND',
    );
  });

  it('refuses ASL it does not implement', () => {
    expect(() => evalParameters({ 'x.$': 'States.Format("a")' }, {})).toThrow(
      'E2E_ASL_UNSUPPORTED',
    );
  });
});
