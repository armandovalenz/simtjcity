// @vitest-environment node
// Stages of the study area progress block, per server status. Pure.
import { describe, expect, it } from 'vitest';
import type { Attempt } from '../session/attempts';
import type { StudyAreaCreate } from '../session/editor-state';
import { areaProgress } from './area-progress';

const attempt: Attempt = { kind: 'studyArea', key: 'k1' };
const inFlight: StudyAreaCreate = { kind: 'inFlight', attempt };
const polling: StudyAreaCreate = { kind: 'polling', attempt, areaId: 'area-x', lastStartedAt: 0 };
const done: StudyAreaCreate = { kind: 'done' };

describe('Feature: study area progress stages', () => {
  it('request out: sending, working, step 0', () => {
    expect(areaProgress(inFlight, null)).toEqual({
      tone: 'working',
      index: 0,
      headlineKey: 'editor.working.headline.sending',
    });
  });

  it.each([
    ['PENDING', 1, 'editor.studyArea.status.PENDING'],
    ['PREPARING', 2, 'editor.studyArea.status.PREPARING'],
    ['VALIDATING', 3, 'editor.studyArea.status.VALIDATING'],
  ] as const)('polling %s is working at step %i', (status, index, headlineKey) => {
    expect(areaProgress(polling, status)).toEqual({ tone: 'working', index, headlineKey });
  });

  it('polling before the first status read counts as waiting to start', () => {
    expect(areaProgress(polling, null)?.index).toBe(1);
  });

  it('READY is success only when the server said READY and no request is running', () => {
    expect(areaProgress(done, 'READY')).toMatchObject({ tone: 'success', index: 4 });
    // A new request over a stale READY area is a new attempt: sending, never success.
    expect(areaProgress(inFlight, 'READY')).toMatchObject({ tone: 'working', index: 0 });
  });

  it('FAILED is a failure, and a stale FAILED does not describe a new request', () => {
    expect(areaProgress(done, 'FAILED')).toMatchObject({ tone: 'failed' });
    expect(areaProgress(inFlight, 'FAILED')).toMatchObject({ tone: 'working', index: 0 });
  });

  it('shows nothing before any request, and nothing for a request that never reached the server', () => {
    expect(areaProgress({ kind: 'idle' }, null)).toBeNull();
    expect(
      areaProgress(
        {
          kind: 'failed',
          attempt,
          error: {} as never,
        },
        null,
      ),
    ).toBeNull();
  });
});
